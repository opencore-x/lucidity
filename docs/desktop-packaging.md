# Native desktop packaging

Run `apps/desktop/scripts/native-package.mjs` once per target after [finalizing the daemon setup payloads](daemon-updates.md#assemble-the-desktop-setup-payload). It produces local installer assets and evidence for a separate publishing step. It never publishes a release or installs the app.

## Inputs

Use a clean checkout of the promoted GitHub `main` commit, Node 22, Corepack with the pinned pnpm, the frozen desktop workspace dependencies and an authenticated GitHub CLI with repository and Actions read access. Use a dedicated release login with a graphical session. Reserve the machine for this job and leave at least 10 GiB free on the checkout and temporary volumes throughout. Allow extra space for the unpacked apps, installers and asset copies.

Save a JSON file outside the checkout. Replace the placeholders below with the full 40-character main commit and the objects returned by `finalize-daemon-setup.ts` for that release. Use absolute local paths and the reviewed 64-character lowercase SHA-256 of each final manifest. Keep secrets out of the file.

```json
{
  "main": "<approved-main-sha>",
  "target": "mac-only",
  "payloads": [
    { "platform": "darwin-arm64", "directory": "/private/tmp/final-arm64", "manifestSha256": "<arm64-digest>" },
    { "platform": "darwin-x64", "directory": "/private/tmp/final-x64", "manifestSha256": "<x64-digest>" }
  ]
}
```

- `mac-only` runs on the Apple Silicon Mac mini. Provide both signed payloads, Rosetta, Python 3, Apple developer tools, a Developer ID identity and the [notarization credentials](desktop-distribution.md). Set `APPLE_KEYCHAIN_PROFILE` and `LUCIDITY_MAC_TEAM_ID` for profile-based signing. The installer also supports its usual Apple credentials and `APPLE_TEAM_ID`. **Execution uploads signed apps and the bundled daemon to Apple for notarization.**
- `windows-tester` runs on Windows x64. Replace the array with one final `win32-x64` object using a Windows path such as `"C:/release/setup"`. This produces an unsigned tester prerelease with a separate feed. Never use these files for stable or Latest.

Use the same daemon release and bootstrap trust across targets. Each manifest must point to `https://api.lucidity.build` and the internal feed at `https://api.lucidity.my/computer-releases/catalogs/internal.json`. The operator must establish the provenance of the reviewed hashes and runtime archives. Compare the release declaration and trusted keys across machines before handoff.

## Windows security fixture

During 0.5.6 packaging the security check looked for `Lucidity Security Fixture.exe` and stopped before testing the binary. Electron Builder uses the configured executable name even when the fixture overrides the product name. Keep the test pointed at that executable and run the disposable fixture in Windows package acceptance. A successful smoke test of the regular app alone does not exercise tampered or missing archives.

## Preview and execute

From the repository root, preview on the target host first.

```sh
node apps/desktop/scripts/native-package.mjs /path/to/package.json
```

The default reads local inputs and prints the plan, command arguments and deferred checks. It checks the host, space, clean checkout, pinned SHA, unused output paths, manifest digests, daemon version, release receipts and runtime matrix. It skips remote queries, builds and signing. Full setup inventory and signature checks happen during packaging.

Only after explicit authorization to package this candidate, remove any `LUCIDITY_DESKTOP_TEST_FEED` override and run the same command with `--execute`.

```sh
node apps/desktop/scripts/native-package.mjs /path/to/package.json --execute
```

Execution verifies current GitHub main and a successful [Prerelease approval](development-workflow.md) with desktop coverage. A promoted PR must match both merge parents and the approved tree. A manual retry must match the exact main commit. Set `PRERELEASE_RUN_ID` to select a particular valid run. The command checks main again before each installer, before assembly and at completion.

The CLI runs dependency builds, desktop types and tests, installer tests, the disposable security fixture and OS encryption smoke. On Mac the encryption check temporarily switches to the CI test Keychain and restores the login's Keychain settings afterward. Each installer gets its own `LUCIDITY_DAEMON_SETUP_PAYLOAD`. Mac checks cover binary architecture, team signature, stapled ticket, Gatekeeper, DMG and ZIP integrity. Each unpacked app launches with an isolated signed-out profile for the renderer and IPC smoke. Use an isolated login because launching a production app can register a URL handler or contact an update feed.

The Intel Mac release runs under Rosetta with `--rosetta-release`. Each launch polling loop gets 150 seconds and each bounded DevTools check gets 120 seconds. CI, native ARM and Windows keep their 45 and 15 second limits.

## Handoff

The installer directories remain under `apps/desktop/release/`. The private run directory is `apps/desktop/release/native-<target>-<main>/`.

- `security/` and `<platform>/` hold private evidence, profiles, screenshots and logs.
- `assets/` contains the exact output of `release-assets.mjs`, including installers, updater files, blockmaps and checksums. The Mac manifest is `downloads.json`. The tester manifest is `tester-<version>.json`.
- `checked.json` records the approval run, source, release IDs and assets directory only after all checks pass. Stop if this receipt is missing.

Give the release operator `assets/`, private `checked.json` and each original private `artifact.json` through a trusted channel. Use the IDs in `checked.json` to locate the installer receipts. The [publisher](desktop-distribution.md) verifies the public files against these original receipts.

| Target | Private installer receipts |
| --- | --- |
| Mac | `apps/desktop/release/<arm64-release-id>-installer/artifact.json` and `apps/desktop/release/<x64-release-id>-installer/artifact.json` |
| Windows tester | `apps/desktop/release/<release-id>-installer-windows-tester/artifact.json` |

Only the files in `assets/` may be public. Keep all receipts outside that directory and never upload the private run directory to a release.

On failure preserve evidence, diagnose the error and move previous outputs aside before retrying. The per-login lock at `~/.lucidity-desktop-packaging.lock` blocks concurrent CLI runs across checkouts. After an interruption, verify that no packaging or child job remains before removing a stale empty lock. The lock does not coordinate other logins or external jobs.

Before publication, verify the candidate is still approved, validate the asset hashes again and complete [native install and upgrade acceptance](desktop-distribution.md). Verify uploaded runtime archives and enroll the daemon and all resulting desktop release IDs in the signed catalog before distributing installers. Publication and catalog changes require separate approval.

Run the synthetic checks independently with `node --test apps/desktop/scripts/native-package-plan.test.mjs scripts/prerelease/verify.test.mjs`.
