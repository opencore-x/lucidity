# Desktop installers and updates

Source stays in the private repository. The planned public `opencore-x/lucidity-releases` repository contains installers, updater metadata and release notes only. Its existence and publication are separate from local packaging. The distribution page links to those assets. Do not publish the private repository's source archive or a GitHub credential.

The stable app checks at startup, after wake and every 15 minutes. It downloads in the background and installs on normal quit, after the existing draft-save handshake. Closing the desktop does not stop the independently installed computer agent. Checks fail without closing the app; development sessions and unpacked acceptance bundles do not enroll in updates. Windows session-end disables on-quit installation because the OS can terminate an installer during shutdown. Test the next ordinary launch/quit before claiming that recovery works on Windows.

Build installers on their native OS, using the pinned pnpm version:

```sh
corepack pnpm --filter @lucidity/shared build
corepack pnpm --filter @lucidity/desktop check-types
corepack pnpm --filter @lucidity/desktop test
corepack pnpm --filter @lucidity/desktop test:installer
corepack pnpm --filter @lucidity/desktop package:installer darwin arm64
corepack pnpm --filter @lucidity/desktop package:installer darwin x64
# On Windows:
corepack pnpm --filter @lucidity/desktop package:installer win32 x64
```

The command requires committed source, retains its commit/tree identity, and refuses to overwrite an existing output. macOS produces DMG and ZIP (the updater needs ZIP); Windows produces a per-user NSIS installer. Neither command uploads files. For local acceptance without a trusted identity, append `--unsigned-test`. These artifacts are labelled test-only and are not release approval. A Mac ad-hoc signature does not establish downloadable-app trust or working Squirrel updates. Distribution requires Developer ID signing/notarization on Mac and an explicit Windows signing decision. The default Windows distribution build requires `LUCIDITY_WINDOWS_PUBLISHER`; unsigned Windows acceptance may be blocked by OS policy. Do not disable Windows protections to make a test pass.

For Mac distribution, configure notarization before building. The Mac mini has a verified Keychain profile named `lucidity-desktop-notary`; use `APPLE_KEYCHAIN_PROFILE=lucidity-desktop-notary corepack pnpm --filter @lucidity/desktop package:installer darwin arm64` (or `x64`). A complete Apple API credential set or Apple ID/app-specific-password/team set is also supported. Do not put credentials in repository files. The packaging entry point rejects missing or incomplete credentials because the pinned builder can otherwise skip notarization with only a warning. Authentication and a working Developer ID identity are prerequisites, not proof that a particular app has passed notarization; verify the resulting app's stapled ticket and Gatekeeper assessment.

Each OS/architecture has its own metadata filename (`stable-win32-x64.yml`, `stable-darwin-arm64-mac.yml`, `stable-darwin-x64-mac.yml`). These are variants of one stable channel. Upload all validated variants into the same draft GitHub release before making it latest; otherwise a platform can lose its feed. Artifacts and metadata named in `artifact.json` must be uploaded together, including blockmaps. Version numbers must increase for updates; changing only a Git tree does not create an upgrade. Publish no version until its exact candidate passes [prerelease approval](development-workflow.md), native installation and real N-to-N+1 acceptance. Enroll each immutable desktop release ID in the daemon compatibility catalog before delivery. An unsigned test may override its baked feed with `LUCIDITY_DESKTOP_TEST_FEED` (HTTPS only); distribution builds refuse that override.

ASAR is packaging, not encryption. The installer stages only bundled output, application assets and build metadata. Main/preload bundles are minified for identified builds and source maps are excluded. Inspect the final archive for original sources, secrets, tests and accidental dependencies; audit the separate daemon archive too. Anyone who receives executable JavaScript can inspect it.

Assemble the three native installer directories with `corepack pnpm --filter @lucidity/desktop release:assemble OUTPUT MAC_ARM64 MAC_X64 WINDOWS_X64`. Paths are relative to `apps/desktop` unless absolute. The assembler requires the same stable version, source commit/tree, Electron version and protocols, rejects unsigned test receipts, verifies every binary/blockmap hash and checks updater YAML against the actual files. It refuses incomplete platform sets and existing output directories. Only the named binaries, blockmaps and updater YAML are copied; source, build directories and private files stay outside the output. `downloads.json` supplies versioned installer links for the distribution page, and `SHA512SUMS` records the assets. Use the manifest's `desktop-vVERSION` tag when publishing. Assembly does not verify OS signatures or authorize publication: native install/upgrade checks and exact-candidate approval still apply. No upload is performed.

Native acceptance uses an isolated desktop profile and disposable paired agent. Verify first launch/sign-in, pairing, saved drafts, two versioned installs, failed downloads, normal quit, shutdown/reboot, preserved credentials, Android continuation and active work during app updates. Test Apple Silicon, Intel Mac and Windows separately. Do not replace the running development agent while other sessions use it. Background agent rollout remains coordinated through task #524 and [daemon updates](daemon-updates.md), independently of this desktop updater.
