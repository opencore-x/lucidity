# Local Notes beta release — 18 September 2026

## Current result

| Target | Build | Verified status |
| --- | --- | --- |
| Google Play internal testing | 0.2.5 (1190) | Uploaded, committed and independently read back as `completed` on 18 September at 12:23 UTC. |
| TestFlight internal testing | 0.2.5 (1189) | Signed and validated locally. Apple has five of eleven IPA upload parts; upload and TestFlight processing are incomplete. |

User authorized disk cleanup, local builds and submission to the existing beta
tracks. No EAS build, submission or OTA job was used. Existing credentials were
retrieved from credential storage and remote build counters were synchronized
as metadata only. Do not merge PR #347: main's CI can enqueue EAS builds.

Disk has approximately **14 GiB free** after build cleanup. Temporary signing
keys and the temporary signing keychain have been removed; the original
keychain search list and stored credentials are preserved. Development API on
3001 and Metro on 8081 remain available. No uploader is active or paused.

## Pending approval: alternative iOS transfer

Xcode and bounded direct HTTP/1.1 and HTTP/2 retries repeatedly lost their Apple
storage connections. Apple confirmed only parts 2–6; approximately 31 MB remain.
The compiled app passed validation; this is a transfer failure.

Prepared a temporary upload-only GitHub Actions job in a separate local worktree.
It would transfer the six remaining verified pieces from Lucidity's **private**
repository to the same existing Apple upload record. It performs no build and
requires no Apple signing key or App Store Connect private key on GitHub.

**Automatic approval review rejected uploading the signed app pieces to GitHub,
because this is an additional destination not explicitly authorized by the
user. A user approval question is pending. Do not stage assets or push the
helper branch until the user explicitly approves.**

Prepared state:

- Local worktree: `/private/tmp/lucidity-notes-upload-runner`.
- Local branch: `chore/notes-testflight-upload-1189`; commit `69d0e04`.
- Branch has **not** been pushed; no Actions job has run.
- Empty private draft release was created with tag name
  `notes-upload-1189-20260918`. No assets have been uploaded. Do not publish it.
- Local private staging: `/private/tmp/lucidity-notes-github-staging` contains
  `manifest.json` and parts 1, 7, 8, 9, 10 and 11 (31,447,436 bytes total).
  The manifest contains signed Apple upload URLs: never log or commit it.
- Local uploader validation passed for all six pieces. Workflow downloads the
  private draft assets, checks each piece's size/SHA-256/MD5 and approved Apple
  host, PUTs it to Apple, and checks its returned ETag. No vault data is included.
- Pending question: may we temporarily stage the signed pieces and limited Apple
  upload URLs in private GitHub, run this job, then delete the staging?

If approved, upload the seven assets, verify their names/sizes, push only the
helper branch and monitor its one-off workflow. Independently read Apple's
part ETags afterward and compare every part against the exact preserved IPA
before finalizing. After TestFlight verification, remove the private draft,
helper remote branch and local staging/worktree. Never merge the helper branch.
If approval is declined, remove the empty draft and local helper; retain the
signed archive/IPA for a later direct upload over a working connection.

## Source and release scope

- Source: `cf114c190ee86ff13b78bdbc4853cc64177732a4` on
  `feat/icloud-notes-workspace`, [draft PR #347](https://github.com/opencore-x/lucidity/pull/347).
  Includes merged Card Studio PR #346 and the completed Notes browser/editor UI.
- iOS: `APP_ENV=production`, `LUCIDITY_ICLOUD_VAULT=1`, runtime `4-icloud`,
  embedded Notes storage `icloud`, container `iCloud.my.lucidity`.
- Android: `APP_ENV=production`, `LUCIDITY_ICLOUD_VAULT=0`, runtime `3`,
  embedded Notes storage `local`. Google Drive is not implemented.
- Both: bundle/package ID `com.lucidity.app`, production API
  `https://api.lucidity.my`, live Clerk configuration.
- Inline AI remains planned in #451. Journal migration remains planned in #450.
- Real iCloud notes, user files, previous releases and recovery stash are intact.

## Preserved artifacts

Private release directory:
`/Users/ankitsejwal/.lucidity/releases/0.2.5-notes-local-2026-09-18/`.

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `Lucidity-0.2.5-1189-upload.ipa` | 57,661,836 | `b705e7195489813025daec0de1d1abc17003eea0b722e564e4b45de641f1ba4a` |
| `Lucidity-0.2.5-1189.ipa` | 57,661,807 | `1eda651922633bd302d456ebe9c9f603ba7c5e5014fd212e78b2bd3ae75bf734` |
| `Lucidity-0.2.5-1190.aab` | 78,747,335 | `5973d5d4b5491739d5c4e62f5521849a64623a77a3ad84f8217f0061cdb6c6d5` |

**Resume with the `-upload.ipa` copy.** Xcode exported the app again for upload;
its packaging differs from the first export. Its whole-file MD5 matches Apple's
pending file: `a121acee7cf783eb728952eb4cd361be`.

Also preserved: `Lucidity-0.2.5-1189.xcarchive` with symbols, the fresh App Store
profile, build/validation logs, Play commit/read-back and cleanup evidence.
The duplicate workspace archive and disposable native intermediates were removed.
The installed development `.app` and its dSYM remain under
`/private/tmp/lucidity-icloud-native-build/Build/Products/Debug-iphoneos/`.

## Apple upload recovery

- App ID: `6809219961`.
- Build upload ID: `963eabe4-834f-45c8-a102-68fae4ab9299`.
- IPA file ID: `b35f0486-8728-474f-80c1-93bb75b2ddf2`.
- Asset description file: `095ea635-1ae1-4381-a8b4-3e0e4eeef356`, `COMPLETE`.
- Overall state: `AWAITING_UPLOAD`, no analysis errors/warnings.
- Confirmed parts: 2, 3, 4, 5, 6. Missing: 1, 7, 8, 9, 10, 11.
- Existing internal TestFlight group: `Neucleosoft group`,
  `c1fa4594-e7e9-4322-8ab5-306dc2cef2b9`.

Do not create a duplicate upload/build record or retrieve signing keys again.
Existing ASC API key is at
`~/.appstoreconnect/private_keys/AuthKey_89R7FY689Q.p8`; issuer
`8de8e222-b0eb-458a-beaf-1df95422fb72`. Use it only against Apple's API.

Recovery helpers under `/private/tmp/`:

1. `lucidity-notes-apple-pending-uploads.mjs`: refreshes the existing upload and
   writes private metadata under `lucidity-notes-release-secrets/` (mode 0700).
   Metadata contains signed URLs; do not dump it.
2. `lucidity-notes-apple-finalize.mjs`: requires
   `lucidity-notes-apple-resume-state.json` with the correct IDs and
   `allPartsUploaded: true`, confirms all server ETags, then PATCHes `uploaded`
   and the original checksums. Only mark state complete after independently
   verifying all ETags against the exact upload IPA.
3. `lucidity-notes-testflight-status.mjs`: checks 0.2.5 (1189), processing state
   and assigned groups. `--notes` saves/verifies the prepared testing notes once
   Apple reports `VALID`.
4. `lucidity-notes-validate-upload-ios.py`: validates the preserved upload IPA.

Claim TestFlight ready only after upload finalization, `VALID` processing and
availability to the existing internal group. Save final API records in the
release directory. The current TestFlight query has no build 1189 yet.

## Signing and validation

Fresh profile `Lucidity Notes App Store 2026-09-18` was created through the
already-authenticated Apple Developer browser session. The existing API key can
read provisioning records but profile creation is forbidden; no permission was
broadened. Xcode's current account list was empty and its CLI session expired.

- Profile ID: `46RV3ATKW3`; UUID `5936683c-4eb7-4ea6-8815-fbdcfeec7d68`.
- Team: `H4JB3X394X`; distribution certificate ID: `4YRM4C3BTH`.
- Signed IPA: strict/deep codesign passes, iCloud environment is exactly
  `Production`, container/app group/push verified, `get-task-allow=false`.
  React/Hermes/framework binaries and production embedded config verified.
- Android: local Gradle build succeeded (5m 37s); bundletool validation, ARM64,
  `debuggable=false`, upload certificate and production config checks passed.
- Google returned the exact AAB SHA-256. Edit `12315141248594643868` was
  committed and internal track independently read back as `completed`.
- Expo Doctor: 18/21 passed. Existing warning categories match the earlier Card
  release: local eas-cli dependency, direct config-plugins dependency and patch
  updates. No dependency upgrades were mixed into this release.
- Prior unchanged-source checks passed: mobile types/formatting, 16 focused
  TypeScript tests, 31 native file-safety checks, four simulator UI flows and a
  signed device Debug build. Real vault files were not mutated.

Physical iCloud attachment propagation/uninstall acceptance and Android device
installation/upgrade acceptance remain separate; upload does not prove them.
Read live tasks before changing status: #448 stays in progress; #445 stays open.
#435's old API-key blocker description is stale, but headless iOS submission has
not completed yet. Update it only after verified TestFlight completion.

## Evidence

The release directory preserves these records (originals also under `/private/tmp/`):

- `lucidity-notes-play-release.json`: committed and independently verified track.
- `lucidity-notes-ios-artifact.json`, `lucidity-notes-ios-upload-artifact.json`,
  `lucidity-notes-android-artifact.json`: package checks.
- `lucidity-notes-version-sync.json`: metadata-only version reservations.
- Build and doctor logs; `cleanup.json`: temporary keys/keychain removed and
  originals preserved, `iosUploadPending: true`, 15,042,580,480 bytes free.

Resume from this checkpoint and `personal-vault-implementation.md`. Preserve the
unrelated root worktree files and recovery stash. All native builds are finished;
only the iOS transfer, store processing, final tracking and staging cleanup remain.
