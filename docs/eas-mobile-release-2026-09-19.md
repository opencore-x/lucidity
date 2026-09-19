# EAS mobile beta release — 19 September 2026

The user explicitly requested EAS builds and submissions after all PRs merged.
This supersedes the earlier preference for local builds for this release. Keep
Google Play on the existing internal track and iOS on TestFlight.

## Source and configuration

- Merged main: `f74c72cbee7f9e317c4a6dfda8787faa1661dd46`, including PRs #346,
  #347 and #348. Its tree matches the tested PR #347 merge resolution.
- Release checkout: `/private/tmp/lucidity-eas-release-20260919`.
- Build source: `03b9c8c9a6674c6604d71d1e099ef8e370f14cb5`, adding only the
  production EAS platform flags and an updated config comment. The existing
  production profile omitted iCloud, so it would select local Notes on iOS.
- Profile correction: [PR #349](https://github.com/opencore-x/lucidity/pull/349),
  branch `chore/eas-icloud-release-20260919`.
- iOS: `production`, iCloud enabled, runtime `6-icloud-journal-quick-capture`.
- Android: `play-internal`, local Notes storage, runtime `3`.
- Both: version `0.2.5`, production API and existing store application IDs.
- EAS profile resolution, production Expo config and branding checks passed.
  The merged-source builds, type checks and targeted tests passed in the PR #347
  conflict-resolution session. No personal data or production schema changed.

## Android

- Version code: **1191** (remote counter incremented from the uploaded 1190).
- Build: [315623e0-8dc8-4e01-a815-29f977c21adc](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/315623e0-8dc8-4e01-a815-29f977c21adc).
- Automatic submission: [af82a1a6-377c-49b1-8be3-4b68bfd5558d](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/af82a1a6-377c-49b1-8be3-4b68bfd5558d).
- Destination: Google Play `internal`, requested release status `completed`.
- Build and automatic submission both report **FINISHED**. The submission
  finished by 18 September 2026 at 20:59:46 UTC, without an error. Track remains
  `internal`, release status `completed`. Physical installation is not verified.
- Request/status receipts: `/private/tmp/lucidity-eas-android-create.json`,
  `/private/tmp/lucidity-eas-android-create.log`,
  `/private/tmp/lucidity-eas-android-status.json`,
  `/private/tmp/lucidity-eas-android-submission-status.json`,
  `/private/tmp/lucidity-eas-android-submit.log`.

## iOS quota blocker

EAS rejected build creation: the account has used its free iOS builds for the
month; reset is **1 October 2026**. No iOS build or submission was created.
The remote counter did increment from 1189 to 1190 before that rejection.
Do not assume 1190 was uploaded or reuse it without rechecking the counter.
Receipt: `/private/tmp/lucidity-eas-ios-create.log`.

EAS local build mode was selected under the existing authorization for local
builds, followed by EAS submission. This still uses the requested EAS build
process and avoids purchasing a subscription. An optional preference question
about local build versus an account upgrade was sent; no plan purchase is
authorized. Do not retry cloud build creation without a quota/plan change.
The separate old partial 1189 upload remains untouched.

Local EAS build succeeded in `/private/tmp/lucidity-eas-ios-worker`, with log
`/private/tmp/lucidity-eas-ios-local.log` and output
`/private/tmp/Lucidity-eas-latest.ipa`. Fastlane 2.240.1 was installed only under
`/private/tmp/lucidity-eas-ruby-gems`. Signature, version 0.2.5 (1191), production
API/live authentication, embedded iCloud storage, production iCloud entitlement,
App Group and runtime were verified. The local worker cleaned up after success.

EAS submission [4b3ac272-c4b2-43b8-9d1b-f8db27ffd80f](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/4b3ac272-c4b2-43b8-9d1b-f8db27ffd80f)
is scheduled for the existing **Neucleosoft group**. Apple processing and tester
availability remain pending. Status and scheduling receipts:
`/private/tmp/lucidity-eas-ios-submission-status.json`,
`/private/tmp/lucidity-eas-ios-submit.log`.

The first scheduling attempt was rejected because EAS's automatic changelog
parameter requires Enterprise. No submission was created by that attempt.
Resubmitting the same IPA without that option succeeded; no plan was purchased.
Set testing notes directly in App Store Connect after the build is available.

EAS initially selected the pre-iCloud profile `N86662LY23`. It was replaced with
the existing validated iCloud distribution profile `46RV3ATKW3` (UUID
`5936683c-4eb7-4ea6-8815-fbdcfeec7d68`). Container, App Group, production iCloud
environment and matching distribution certificate were verified. The profile
was updated and read back in EAS; the distribution certificate is unchanged.
The old profile is backed up outside the repository under
`/private/tmp/lucidity-eas-profile-backup`. The local build passes the existing
Apple Team ID and freezes credential changes.

Local build number is **1191**. Disk cleanup removed inactive generated Xcode
libraries while retaining `Lucidity.app` and its dSYM, plus the old native Quick
Capture checkout's generated Pods directory. Its API process/node dependencies,
source and signed release archives remain intact. Exact removal list:
`/private/tmp/lucidity-eas-release-cleanup.json`. Monitor free space during archive.

## Remaining boundaries

Journal #450 remains in progress. Delivering this binary does not apply SQL 0041,
deploy the API, enable the private migration flag or migrate personal history.
Those rollout and physical-device checks remain separately tracked.
Android physical installation/update acceptance remains #445.

## Preserved release artifacts

Directory: `/Users/ankitsejwal/.lucidity/releases/0.2.5-eas-2026-09-19/`.
Both store bundles, the iOS archive/dSYMs, checksum receipts, build logs and
cleanup receipt are preserved there. The old 1189 release is untouched.

| Artifact | Bytes | SHA-256 |
| --- | --- | --- |
| `Lucidity-0.2.5-1191.ipa` | 57,741,463 | `22188ee48574a6643bfa03e4023d8c1454949dbb76a584c5ed4a68b15f9d579c` |
| `Lucidity-0.2.5-1191.aab` | 78,798,267 | `9f283a1445687c31bad549d9d216eb567cfd53c4a396476b6cbbec007400dae2` |

The original workspace's unrelated edits and dependency stores are preserved.
Only the two public production config values were copied into the isolated
checkout's ignored `.env.production`; no secret environment file was copied.
