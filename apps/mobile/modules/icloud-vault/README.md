# iCloud vault

Local Expo module for the user-owned `iCloud.my.lucidity/Documents` vault.
Implementation status and product decisions: [tracking document](../../../../docs/personal-vault-implementation.md).

## Rollout

`LUCIDITY_ICLOUD_VAULT=1` at Expo config/prebuild **and** bundle time enables the
entitlements and the iOS backend. The validation runtime is `4-icloud`; the
ordinary build remains on the existing local notes backend with runtime `3`.
Native changes require a rebuild. Do not enable general rollout before the
signed device tests pass. Existing sandbox notes are preserved but not yet
copied into iCloud by this implementation.

## File behavior

- Swift owns coordinated atomic I/O. Apple owns sync transport.
- Metadata discovery includes undownloaded documents; listing doesn't download
  the vault. Opening a note requests its contents, with a bounded download wait.
- Reading returns an opaque revision bound to the current account session and
  content. Overwrite requires that revision; a stale editor cannot overwrite a
  newer file. Append is a coordinated read/modify/write.
- Unresolved iCloud conflicts block writes and leave versions intact. The editor
  can save the draft as a separate note. Full conflict-version resolution is
  still tracked by #180.
- Account changes clear note queries; in-flight operations check account identity.
- Explicit Delete removes one confirmed Markdown note with a coordinated
  `.forDeleting` operation and matching account/content revision. It rejects
  stale revisions, conflicts, directories and unsafe paths; parent folders and
  attachments stay intact. App removal, reset and sign-out never call this action.
- No remote API, telemetry, vault reset, recursive deletion, or uninstall cleanup.
- No first-run seed in the cloud directory. Reopening an existing vault only
  discovers its files.

`VaultFiles` is Foundation-only and exercised by
`bash apps/mobile/scripts/test-icloud-native.sh` from the repo root. On macOS,
NSFileCoordinator needs access to its system service; restricted execution may
fail even when direct filesystem writes are permitted. The native bridge is
also compiled with the full iOS app.

## Disposable device proof

`apps/mobile/scripts/icloud-spike` generates a tiny SwiftUI validation app using
the same `VaultFiles` implementation, with separate bundle ID
`com.lucidity.app.vault-proof`. This preserves the installed main app and its
local data. Its single designated note is
`Lucidity Validation/Device round trip.md` in the production iCloud container.

1. Sign into the paid Apple team in Xcode. Register/associate the container with
   the proof bundle and main app, and verify the signed entitlements/profile.
2. Generate the project with `create-project.rb OUTPUT_DIRECTORY` using a Ruby
   environment with CocoaPods' `xcodeproj` gem.
3. Build/sign/install the proof app and inspect its result. Device creation/read
   alone is not proof of upload or cross-device sync.
4. Verify the note in Mac Finder, edit the disposable note there, reopen it on
   the phone, and verify its content. Record the account, build and timestamps
   without copying personal data or credentials into logs/docs.
5. Confirm upload before uninstalling **only the disposable proof app**. Check
   Files/Finder access, reinstall, and verify existing content is unchanged.
6. Repeat acceptance in the actual Lucidity build, including an attachment once
   attachment support lands, before checking off #174/#175/#176/#448.

No real Obsidian migration or deletion of the installed main app is part of this
proof. #181 follows only after the acceptance evidence is recorded.

### Latest result

On 18 September 2026 the proof app signed, installed and passed an iPhone → Mac
→ iPhone Markdown round-trip. Removing and reinstalling **the proof app** left
the cloud note intact; the reopened content matched the Mac SHA-256. The full
Lucidity iCloud build also signed successfully, but its device UI and attachment
acceptance remain pending. See the tracking document for hashes and evidence.

The proof screen is a snapshot: `Uploaded: false` immediately after creation is
normal. “Run again” refreshes the report; successful Mac access and the later
`Uploaded: true` were verified during the test. The separate proof app can test
this without replacing the main app. Ankit subsequently authorized installing
the full development app over TestFlight; see the latest implementation checkpoint.

### Full development app configuration

Run `corepack pnpm --filter @lucidity/mobile ios:icloud` to prebuild and run with
the iCloud flag. Direct Xcode builds must also receive
`APP_ENV=development LUCIDITY_ICLOUD_VAULT=1`. Setting it only on Metro does not
change `EXConstants.bundle/app.config` embedded in an installed Debug app.
Check that file in the signed app for `extra.notesStorage: icloud` and runtime
`4-icloud` before installation. The combined build includes Card Studio's SQLite.
An older binary with `notesStorage: local` opens the sandbox, often showing only
`Welcome.md`, even when the iCloud vault contains hundreds of files.
