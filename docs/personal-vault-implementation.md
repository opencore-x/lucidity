# Personal vault implementation

Started 17 September 2026. This is the implementation checkpoint for Lucidity
**#448** (`01a0ae50-908f-73b5-b271-05642b4d4972`), project
`019c3705-bee7-7d39-aed8-18bfd0344ae1`. Recheck live tasks before updating them.

## Product decisions

- Apple v1 uses the user's iCloud; no provider picker, hosted vault, or extra
  app-level encryption. Markdown remains portable; PDF/image documents follow.
- AI access is expected. Connecting a vault establishes ongoing access; no
  per-note approval prompts. Explain AI-provider processing once and accurately.
- Apple handles sync. Normal operation is quiet. Only loading delays and
  actionable failures/conflicts need UI. Preserve competing edits.
- Uninstall, reset, disconnect, sign-out, or a fresh empty cache must never
  delete the cloud vault. Reinstall must reopen it without reseeding/overwriting.
- Ankit will migrate his **entire** Obsidian vault only after device/sync and
  uninstall/reinstall confidence. Preserve attachments, folders, relative links,
  and hidden Obsidian configuration; copy/verify first and keep rollback.
- Do not claim all data stays on-device, only the user can decrypt, or no content
  ever reaches our servers without checking AI/relay/derived-output paths.

Proposed copy:

> **Your personal vault**
>
> Your notes and documents live on your devices and in your personal iCloud.
> You keep control of your files.

> Lucid can read and edit this vault. Relevant content may be processed by your
> configured AI provider.

After verification:

> Deleting Lucidity does not delete files stored in your iCloud vault.

Cloud survival covers uploaded files, not changes that never reached iCloud.

## Work sequence

1. **#174 / #175**: prove `iCloud.my.lucidity`, paid signing, Files visibility,
   note round-trip on iPhone and Mac. Membership is active; old account blockers
   are stale. Container/provisioning and the disposable note round-trip passed
   on 18 September; full-app acceptance and Files presentation remain.
2. **#176**: native Expo Swift file backend behind the existing `NotesBackend`.
   Coordinated atomic I/O, safe paths, metadata discovery, downloads, account
   changes and external changes. Never silently switch storage on errors.
3. **#180**: quiet integration, preserve unsaved edits and conflicts, actionable
   failures, real-device and uninstall/reinstall tests with disposable data.
4. **#448**: document import/preview/export, trust wording, AI connection/data-flow
   review. Additional providers and extra encryption remain deferred.
5. **#181**: entire-vault migration only after the acceptance evidence is recorded.

## Current checkpoint

### Floating controls, Delete and AI approval — 18 September, 16:33 IST

Ankit approved #451's inline AI interaction and explicitly deferred implementation.
The task description/comment and `notes-ai-editor.md` now record that approval.

Notes now offers Delete on long press in both browser and file drawer. The shared
deletion hook reads a revision before showing a file-specific confirmation, then
removes only that note. Native Swift coordinates with `.forDeleting`, refuses
stale/account-mismatched revisions, conflicts, directories and unsafe paths, and
never removes parent folders or attachments. An open dirty note must be saved or
discarded first. No removal hooks were added to app reset, sign-out or uninstall.
Older native binaries report that an updated build is needed. The sandbox backend
also supports single-note deletion with a content revision check.

Read/Edit retains its style but floats at the bottom right, 12 points above the
footer. Save sits beside it while editing; both move above the formatting toolbar
when the keyboard is open. The top row is gone. Footer text is 8 points lower;
scroll padding accounts for the footer and floating controls, including long names.

Validation: mobile types and formatting, 16 focused TS checks, 31 native file
safety checks, and four simulator UI scenarios pass (120.097s). Tests cover
confirmed/cancelled deletion from both entry points, preserved folders/attachments,
floating placement and final-line clearance, source editing/keyboard, themes,
long filenames and unsaved navigation. Reviewed and refreshed synthetic screenshots.
No real user vault files were deleted or edited.

Signed iCloud Debug build succeeded and was installed **in place** on Ankit's
iPhone at 16:33, with version 0.2.5 (1286), runtime `4-icloud`, embedded iCloud
storage and the new removal method. API and phone Metro remain on 3001/8081.
Automatic launch at 16:34 was refused because the phone was locked; open
Lucidity after unlocking. Installation succeeded independently of that refusal.
Artifacts: `/private/tmp/lucidity-notes-delete-build.log`,
`/private/tmp/lucidity-notes-delete-install.json`,
`/private/tmp/lucidity-notes-floating-ui.xcresult`,
`/private/tmp/lucidity-note-delete-native.log`. This does not claim physical
iCloud deletion propagation or close the existing vault release gates.

### AI interaction clarification — 18 September

Ankit clarified #451's UI: seamless inline text/paragraph edits and whole-note
requests, rather than the existing chat-style interface. The live ticket and
[AI editor plan](notes-ai-editor.md) now replace the chat-sheet proposal with a
compact contextual prompt and changes inside the note. Direct draft edits, Undo
and Save remain chosen. Proposed details include selection/paragraph/cursor
targeting, a prompt above the keyboard, changed-region highlighting and temporary
answers outside the Markdown. These details are for discussion; no AI code was
implemented. Formatted reading needs reliable source-range mapping before it can
offer this interaction; source mode already tracks native text selection.

### Compact document and AI plan — 18 September, 13:38 IST

Ankit requested less space above the Markdown. The document navigation title now
shows the note name on one truncated line. Theme switching moved into the file
drawer. The separate folder/filename row is removed; Read/Edit and Save share
one row. A lower, softly blurred overlay footer carries the full wrapping
filename, file icon, folder subtitle and word count/draft status. Scroll padding
tracks the footer height so final lines remain readable. The editor's formatting
toolbar still sits just above the keyboard.

Mobile TypeScript and formatting pass. Simulator checks pass for compact header
and footer geometry, theme switching, long filenames, scroll-under/footer end
clearance (14.744s), plus the full browser/editor and drawer/unsaved-guard flows
(2 tests, 77.776s). Native blur now remounts on theme changes: updating its tint in
place left the intensity animator active during simulator appearance changes.
UI test selectors wait for the action sheet and distinguish nested Markdown text.
No production animation waits were disabled. Dark/light, long-title, drawer and
keyboard screenshots are reviewed and saved in the design assets folder.

Artifacts: `/private/tmp/lucidity-compact-notes-scroll-final.xcresult` and
`/private/tmp/lucidity-compact-notes-workflows.xcresult`. All fixture data is
synthetic; no real vault files changed. Native build 0.2.5 (1286) remains suitable;
no native rebuild or store release is needed for this JavaScript change.

AI is **planned, not implemented**, in new child **#451**
(`01a0b38a-94a2-7fae-af6f-2ff63b6c00b3`). Ankit delegated the saving choice:
AI answers questions, applies requested changes to the current draft with Undo,
and the existing Save action persists them. Reuse the composer, track document
and revision identity, and prevent delayed responses overwriting later edits.
Read [the AI editor plan](notes-ai-editor.md) for context, transport/privacy,
connected-computer dependency and acceptance details. Journal stays separate.

### File drawer and Journal status — 18 September, 11:54 IST

After approving the combined app, Ankit requested a sidebar icon instead of the
Notes avatar, opening a folder/file drawer from the right, plus a sun/moon action
when Markdown is open. Implemented on both Notes routes. The drawer shares rows
with the main browser, searches names/paths, expands the current note's parents,
and highlights it. File selection dismisses the modal before navigation/native
preview. Editor switching replaces the route and preserves the existing unsaved
draft guard. The theme action uses Lucidity's shared appearance state.

Mobile type checks, 8 tree/Markdown tests and all three simulator UI scenarios
pass across the recorded runs. The drawer scenario proves Keep editing retains
the draft, Discard opens the selected note and Back returns to the browser.
Screenshots and exact validation scope are in [the design review](notes-workspace-design.md).
This is JavaScript-only; the installed combined native build remains suitable.
The isolated simulator preview uses
`EXPO_OVERRIDE_METRO_CONFIG=scripts/vault-preview/metro.config.cjs` on port 8093;
the physical phone stays on the full app's Metro at 8081.

Ankit also asked what had happened to Journal. Rechecked live #450: **pending**.
The feasibility and data-flow audit is complete; no Journal migration has been
implemented and no Journal records have been moved/deleted. Existing Journal
continues using the API/database. Its separate plan covers capture, history,
corrections, derived observations, search and AI/relay paths. Moving files alone
cannot establish “never reaches Lucidity servers.”

### Card Studio integration and Welcome-only diagnosis — 18 September

The 09:31 reinstall below used an older binary. Although Metro advertised iCloud,
the signed app's `EXConstants.bundle/app.config` embedded `notesStorage: local`
and runtime `3`. The iOS backend reads that embedded configuration, which explains
why Ankit saw only the sandbox's `Welcome.md`. The real Mac iCloud Documents
folder has 544 files, including 195 Markdown files and no root `Welcome.md`.
Do not move or reimport the real vault to fix this build configuration problem.

PR #346 is merged into `main` at `18aeff05904874326d4aee950ebd44164ada8196`.
The shared checkout was 16 commits behind; it is now on
`feat/icloud-notes-workspace`, based on that main commit, with the unique Notes
changes restored. All Card Studio code is unchanged from main. Original shared
changes are recoverable from stash `07cd61ec81f04ae89f20aa3acdd91d17c666d80f`
and `/private/tmp/lucidity-notes-pre-integration-20260918`. Do not pop that whole
stash: it contains stale copies of merged Deck/GitHub changes.

The combined native build needs both Expo SQLite and ICloudVault. Its validation
runtime is `4-icloud`; ordinary builds retain main's runtime `3`. The dedicated
`corepack pnpm --filter @lucidity/mobile ios:icloud` command supplies the iCloud
flag throughout an Expo native run. For direct Xcode builds, also set
`APP_ENV=development LUCIDITY_ICLOUD_VAULT=1` on **xcodebuild itself**, not just
prebuild or Metro. Inspect the final signed app's embedded `notesStorage` and
runtime before installation. A Metro manifest alone is insufficient.

Integration checks: shared/db builds, mobile/API/daemon type checks and 28 focused
Notes/Card Studio/plugin tests and full iOS Metro export pass. API and full-app Metro are running from this
checkout again. The signed native build passed and **0.2.5 (1286)** was installed
on Ankit's iPhone at 09:57 IST. Its embedded config is verified as development,
`notesStorage: icloud`, runtime `4-icloud`, API `http://mac-mini.local:3001`.
Signed entitlements include `iCloud.my.lucidity` and `CloudDocuments`; the generated
native provider registers both `SQLiteModule` and `ICloudVaultModule`.

At 09:58, the subsequent launch was blocked by iOS because the phone was locked.
Ankit was asked to unlock/open Lucidity. **Actual vault discovery in the combined
phone app is still pending**; do not claim the 195 Mac notes have been observed
on the phone yet. No real vault files were changed. Logs/artifacts:

- `/private/tmp/lucidity-combined-native-build.log` (`BUILD SUCCEEDED`)
- `/private/tmp/lucidity-icloud-native-build/Build/Products/Debug-iphoneos/Lucidity.app`
- `/private/tmp/lucidity-combined-install-device.json` (successful install)
- `/private/tmp/lucidity-combined-phone-console.log` (locked-device launch refusal)
- `/private/tmp/lucidity-current-api.log` and `lucidity-current-metro.log`

Do not reinstall the older 0.2.3 artifact from a different directory or restart
the Card Studio worktree's old servers. The current shared checkout contains both
features. Preserve the real vault and finish phone acceptance when it is unlocked.

### Development app reinstalled — 18 September, 09:31 IST

Ankit explicitly requested reinstalling the iPhone development app and managing
the existing Metro/API instances. This supersedes the earlier instruction to
preserve the phone's TestFlight installation. The signed Debug app with the
current native iCloud module was installed successfully as `com.lucidity.app`
on Ankit's iPhone 14 Pro and launched; its running process was verified.
The artifact is `lucidity-icloud-native-build/Build/Products/Debug-iphoneos/Lucidity.app`
under `/private/tmp` (version 0.2.3, build 1270, signed at 02:04 after the latest
native source changes). Current JavaScript comes from this workspace's Metro.

- Stopped the old `/private/tmp/lucidity-card-studio` API/Metro and our isolated
  preview on 8093. The active API and Metro now run from this checkout.
- API: `http://mac-mini.local:3001` (PID 7259 at verification), root health returns
  HTTP 200. Metro: `http://mac-mini.local:8081` (PID 10100), packager status running.
- Metro runs with `APP_ENV=development`, `LUCIDITY_ICLOUD_VAULT=1` and
  `REACT_NATIVE_PACKAGER_HOSTNAME=mac-mini.local`. Manifest verified the full app
  entry, current workspace, development environment, iCloud storage and local API.
- Wi-Fi changed during installation. Retried successfully after reconnection;
  the Mac's address was `192.168.1.16` at verification. Hostname-based API/Metro
  configuration avoids advertising the preceding address. Phone launch explicitly
  used `-RCT_jsLocation mac-mini.local:8081`.
- Metro logs show successful bundling and restored signed-in state after launch;
  local API requests return 200. This is installation/connectivity verification,
  not completion of the remaining native iCloud acceptance cases.

Logs: `/private/tmp/lucidity-current-api.log`, `lucidity-current-metro.log`,
`lucidity-dev-reinstall-retry.log` and `lucidity-dev-phone-console.log`.
Do not point the physical app at the synthetic preview server. Keep the iCloud
flag enabled when restarting its Metro or rebuilding for this validation session;
the existing `luc-ios` alias does not set that flag itself. Recheck process IDs
and reachability before managing instances in a later session. No release was
uploaded to TestFlight and no user vault files were changed during reinstall.

### Notes design revision — 18 September, 03:50 IST

Ankit revised the presentation: navigation says **Notes**, with an Obsidian-like
Markdown workspace. Vault marketing and broader vault features are deferred.
The latest implementation replaces the large trust hero and category filters
with a compact workspace row, expandable file tree, Files/Recent, filename
search, and a shared Read/Edit document surface with a Markdown toolbar.
Storage & privacy and import remain available from the overflow menu.
Follow-up consistency change: the browser inherits the shared collapsing large
Notes title and uses the app's avatar menu. The compact editor also has UserMenu.
The isolated preview now uses a real native stack and the real menu, with only
account hooks replaced by synthetic data; the earlier separate theme button was
preview-only and has been removed.

Read previews an unsaved draft without discarding it. Source editing remains
plain Markdown, with explicit Save, existing revision/conflict checks and the
unsaved-navigation guard. Native storage and real vault files were not changed
by this design pass. Used the requested better-ui and emil-design-eng skills.

See [Notes workspace design](notes-workspace-design.md) for decisions, the
Before/After review, screenshots and scoped validation. TypeScript, 16 focused
tests, production Metro export and simulator interaction checks pass. The
simulator fixture uses real UI components with synthetic in-memory notes;
physical-device production navigation and native document acceptance remain
separate. **This supersedes the earlier screen design, not the release gates.**

### Overnight work authorized, 18 September

Ankit asked to finish the Notes/Vault screen while he sleeps, then **last** check
whether Journal can move into the Lucidity folder without journal data reaching
Lucidity servers. Do the Journal storage/data-flow investigation only after
Notes/Vault implementation and checks. Do not equate a local file copy with
removing server/AI data paths.

Ankit reports he has now moved the Obsidian files from the Mac into the Lucidity
iCloud folder and authorized using them for testing. Read-only inventory,
rendering and link checks are authorized. Keep write/conflict/import/uninstall
tests on disposable validation files; do not alter real note contents. This
supersedes the earlier note that the user had not moved his vault.

The simulator may have been stopped during disk cleanup. Restart it for visual
verification as needed. Preserve the main TestFlight installation on the phone.

### Overnight implementation verified — 18 September, 02:17 IST

- Built the folder/file browser, name search, Notes/Documents filters, new-note
  sheet, native multi-file import, QuickLook preview/export and privacy sheet.
  Imports retain originals and suffix duplicate names; previews use disposable
  cache snapshots. Neither path sends content to a Lucidity endpoint.
- Added Obsidian wiki/relative links and attachment navigation, including unique
  nested-vault paths. Remote images require an explicit open rather than silently
  contacting external hosts. Original Markdown is never rewritten for rendering.
- Apple protection, file ownership and AI access wording is on the screen. Normal
  syncing is quiet; conflicts/upload errors remain visible. No custom encryption.
- Fixed native enumeration skipping a real folder after a symlink, plus Foundation
  `/var` versus `/private/var` root aliases. Added import/preview/account/path tests.
- **Passed:** final signed device build, arm64 simulator build, production Metro
  export, mobile and daemon TypeScript, 13 TS/plugin tests, 22 native safety checks.
  The browser XCTest passes search/create/privacy/open interactions. Reviewed dark,
  light, new-note and privacy screenshots using synthetic data. This exercises the
  actual browser component; its fixture does not prove native picker/preview UI.
- Read-only real-vault inventory: **544 files, 530 visible, 14 hidden, 195 readable
  Markdown notes**, 172,073,919 bytes. All 544 baseline file hashes still match.
  The native core also lists all 530 visible files and reads all 195 notes. Of 249
  wiki references, 193 resolve and 56 have no matching target under current link
  rules. No private contents or full inventory are checked into the repository.
- Physical-phone PDF import, snapshot/read and production metadata query pass.
  `Attachment proof.pdf` reports uploaded=true, cloud=true, hidden=false, no
  upload error, and appears in native enumeration and NSMetadataQuery. SHA-256:
  `62f70a669b304bcf37c3aa548fb6b1d507fffbda685a7fde4e532c3be41b4295`.
  **Mac arrival is not verified**: it still sees only the earlier validation note.
  A newly created disposable `Sync marker.md` is also absent on the Mac. Treat this
  as unresolved cross-device propagation, not completed attachment acceptance.
  Do not uninstall the proof app again until independent attachment access passes.
- Existing Claude MCP notes connection repointed in `~/.claude.json` to the new
  Lucidity Documents root. The old Notes path is empty. Private config backup:
  `~/.claude.json.before-lucidity-vault-20260918`. **Restart that MCP client** to load
  the new environment. Daemon `notesPath` was unset and remains unset; there was no
  existing daemon connection to repoint. #181 is in progress.
- Removed private-path details from the daemon's notes-context error log.
- Last, completed the **Journal feasibility audit** and created **#450**. See
  [Journal in the personal vault](journal-personal-vault.md). Journal currently
  uploads transcripts and derived records; moving it needs a complete backend and
  transport migration. Corrected misleading relay comments that equated opaque
  JSON forwarding with end-to-end encryption; runtime behavior is unchanged.
  No live Journal history or server records were changed.

**Release status:** code is in the working tree, **not shipped to TestFlight**.
`LUCIDITY_ICLOUD_VAULT=1` remains a validation build switch. Main TestFlight app is
untouched. Remaining release checks: full React Native/native UI on a physical
device, cloud-only/offline/account/full-storage cases, PDF Mac arrival and
uninstall/reinstall preservation, existing sandbox-note migration, and the
remembered daemon vault connection. Do not mark the umbrella task complete.

Latest evidence (local `/private/tmp` artifacts):

- `lucidity-vault-final-signed-build.log`, `lucidity-vault-final-export.log`
- `lucidity-vault-ui-tests-verified.xcresult`, `lucidity-vault-ui-verified-captures/`
- `lucidity-vault-metadata-report.txt`, `lucidity-vault-sync-marker-report.txt`
- `lucidity-vault-user-inventory-before.json`, `lucidity-vault-user-inventory-final.json`

Simulator: iPhone 17 Pro Max `66A5B99A-10F3-4D56-9705-C7E9E7CF99B5`.
Visual fixture uses `scripts/vault-preview/metro.config.cjs` on localhost port 8093
and launch argument `-RCT_jsLocation localhost:8093`; it is never imported by the
production app. Kept generated app binaries and build/test logs, removed only
our generated compiler caches to restore roughly 10 GB free disk space.

### Earlier implementation checkpoints

Updated during the 17–18 September implementation session:

- **#448, #174 and #176 are in progress**; #175 was already in progress. No task
  has been marked completed. Device validation and real-vault migration remain.
- Scaffolded `apps/mobile/modules/icloud-vault` with Expo's official generator.
  Native `VaultFiles.swift` provides coordinated atomic create/read/append/write,
  bounded download waits, path/symlink guards, opaque account/content revisions,
  stale-write rejection and conflict preservation. No delete/reset API exists.
- `VaultMetadata.swift` uses a persistent metadata query for cloud placeholders
  and external changes. The Expo bridge observes iCloud account transitions.
- iOS adapter `lib/notes/index.ios.ts` selects iCloud **only in validation builds**
  with `LUCIDITY_ICLOUD_VAULT=1` at config/prebuild/bundle time. Normal builds and
  Android retain existing local notes. An enabled iCloud backend never silently
  falls back to the sandbox. Existing local notes are not moved or deleted.
- Runtime version bumped **2 → 3** because a native module was added; validation
  builds use **3-icloud** so an OTA cannot cross the entitlement/storage boundary.
- Config plugin is wired behind that build switch and merges existing container,
  App Group and push entitlements. Prebuild verified the resulting entitlements.
- Editor keeps the revision opened for editing, reports save errors, offers
  “Save a copy” for conflicting changes, and guards leaving an unsaved draft.
  Input pauses while saving so a pending save cannot discard newer keystrokes.
  Notes screens show actionable retry errors, not a sync-state dashboard.
- **Verified:** TypeScript check; 8 focused TS/plugin tests; 16 Foundation-native
  safety checks. Native tests need unsandboxed execution for NSFileCoordinator's
  system service (sandboxed runs fail with Cocoa error 512).
- CocoaPods installed/autolinked `ICloudVault`. **Full unsigned iOS build passed**
  on 18 September with the final Swift sources (bridge, metadata query and file
  core). Build: `/private/tmp/lucidity-icloud-native-build`; log is the sibling
  `.log`. Unsigned compile proves integration, not provisioning or actual sync.
- iOS Metro production export passed with the iCloud build flag; artifact:
  `/private/tmp/lucidity-icloud-export`; log: `/private/tmp/lucidity-icloud-export.log`.
- Separate disposable SwiftUI proof app lives in `scripts/icloud-spike`; build
  with `create-project.rb` (CocoaPods' xcodeproj Ruby gem). Bundle ID is
  `com.lucidity.app.vault-proof`, so testing doesn't replace the installed main
  app. Uses the production container and only `Lucidity Validation/Device round trip.md`.
- **Unsigned proof-app build passed** with the same production file core. Log:
  `/private/tmp/lucidity-vault-proof-compile.log`.
- **Signing unblocked on 18 September:** Ankit signed into Xcode. The disposable
  proof app and full Lucidity iCloud build now both sign successfully with paid
  team `H4JB3X394X`. Verified profiles authorize `iCloud.my.lucidity` for both
  bundle IDs. Main-app signed entitlements also retain App Groups and push.
  The old “No Accounts” / API-key authentication failures are historical; use
  the Xcode account for this workflow, without broadening API-key permissions.
- Physical iPhone is available: CoreDevice ID
  `846020F8-17AB-5D5C-A3F6-62F9B0D08325`. Use devicectl outside sandbox. Other
  existing device/dev-server workflows were left alone.
- **Still to do:** full Lucidity device/UI tests and Files presentation;
  offline/download/conflict/account-change cases; attachment implementation and
  preservation tests; existing-local-notes migration path; AI
  connection/data-flow review; #181 entire Obsidian vault migration after proof.

### Signed device evidence — 18 September, 01:07–01:13 IST

Used the paired iPhone 14 Pro and separate `com.lucidity.app.vault-proof` app.
Ankit's main TestFlight Lucidity installation remains in place. The test touches
only `Lucidity Validation/Device round trip.md` in the production container.

- Paid signing and installation succeeded. Provisioning profiles for both the
  proof app and `com.lucidity.app` include the intended iCloud container.
- The phone created/read the note; the same bytes appeared at the Mac path
  `~/Library/Mobile Documents/iCloud~my~lucidity/Documents/`.
- Appended a marker to that disposable note on the Mac. The phone received it
  after normal iCloud propagation. An immediate read was briefly stale; the
  subsequent read contained the marker and reported `Uploaded: true`.
- Uninstalled **only the proof app**. The Mac cloud file remained unchanged.
- Reinstalled the same proof binary. It reopened the existing note with the
  Mac edit intact, `Uploaded: true`, and matching phone/Mac SHA-256:
  `f8414e550f2826b1b5aa983bf29ac46fe14ab29b39bea87a484ca2da2c87115c`.
- Initial `Uploaded: false` is a snapshot taken immediately after creating the
  file, not a failed-sync result. The proof UI refreshes with “Run again” or a
  relaunch; it does not continuously refresh its diagnostic report.

Evidence artifacts:

- `/private/tmp/lucidity-vault-proof-signing-recheck.log`
- `/private/tmp/lucidity-icloud-signed-build.log`
- `/private/tmp/lucidity-icloud-signed-entitlements.txt`
- `/private/tmp/lucidity-vault-proof-acceptance.json`
- `/private/tmp/lucidity-vault-proof-reinstalled-report.txt`

This proves the production **file core** on a real device and preservation of
this uploaded Markdown file. It does not yet prove the Expo/React Native UI,
metadata event bridge, attachment support or all failure cases. The full signed
Lucidity build was compiled but not installed over TestFlight. Keep the
validation flag until those remaining acceptance checks and local-note migration
are ready. The user subsequently moved his vault; see the overnight checkpoint.

### Reproducible checks

Run from repository root unless otherwise stated:

```sh
node node_modules/typescript/bin/tsc --noEmit -p apps/mobile/tsconfig.json
bash apps/mobile/scripts/test-icloud-native.sh
```

From `apps/mobile`:

```sh
node --import tsx --test lib/notes/createICloudBackend.test.ts lib/notes/vault-browser.test.ts plugins/withICloudVault.test.cjs
LUCIDITY_ICLOUD_VAULT=1 node node_modules/expo/bin/cli prebuild --platform ios --no-install
```

The globally installed pnpm shim tried to download/verify the project's pinned
pnpm and failed under network restrictions. Direct local Node binaries work;
no dependency versions were changed to bypass that failure. The current Swift
compiler also crashes if its module-cache path mixes `/tmp` and `/private/tmp`;
the native-test script uses the canonical workspace `.expo/vault-swift-cache`.

## Working-tree care

At start, unrelated edits already existed in GitHub connection/API/DB code,
Deck components, search, release workflow, changelog, and briefing prompt. Do not
revert or fold those into this task. Handoff and AGENTS.md were already untracked.
Keep this document updated as implementation and checks progress.

## Required acceptance evidence

- Native compile and autolinking/config output.
- Real-device create/read, Mac external edit, iPhone refresh.
- Offline edits, cloud-only open, interrupted saves and competing edits.
- Unavailable/full iCloud and account transitions without overwrites/deletion.
- Synced note + attachment survive uninstall; Files/Finder and reinstall can
  access byte-identical data. Use disposable data, not Ankit's real vault.
- No unintended vault/preview content in telemetry or server storage.
- Full-vault copy inventory/content verification before migration cutover.

## References

- [Session handoff](mobile-task-handoff.md)
- [Apple document sync](https://developer.apple.com/documentation/uikit/synchronizing-documents-in-the-icloud-environment)
- [Apple app deletion](https://support.apple.com/guide/iphone/remove-or-delete-apps-iph248b543ca/27/ios/27)
- [Expo local modules](https://docs.expo.dev/workflow/customizing/)
