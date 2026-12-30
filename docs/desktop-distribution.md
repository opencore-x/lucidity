# Desktop installers and updates

## Every installer carries the computer agent

Mac 0.3.0 shipped with the daemon payload (518 MB DMG, release IDs ending in `-setup-...`). Mac 0.4.0 and 0.5.0 and the Windows tester 0.5.0 did not (130 MB DMG, no `-setup-` suffix), because `LUCIDITY_DAEMON_SETUP_PAYLOAD` was optional and nothing failed without it. New users then saw "This build does not include computer setup yet" in onboarding.

`package:installer` now refuses to build a distribution or `--windows-tester` installer without `LUCIDITY_DAEMON_SETUP_PAYLOAD`; only a plain `--unsigned-test` build may omit it. `release:assemble` refuses any receipt without `daemonSetupSha256`, for stable, Mac-only and tester assembly. Prepare the payload as described in [Assemble the desktop setup payload](daemon-updates.md#assemble-the-desktop-setup-payload), sign it on Mac first, and enroll the resulting release IDs in the daemon catalog before publishing. The payload's daemon version must be one the published catalog lists.

## Test a fresh Mac setup before publishing

On 19 December 2026 the first Intel preview passed notarization but setup
exited before opening a session. Under Rosetta the signed x64 Node 22.17.0
crashed in V8's `SetPermissions` even with `node -p process.arch`. Both Mac
targets used only the JIT entitlement. For this Intel Node binary, setting both
`com.apple.security.cs.allow-jit` and
`com.apple.security.cs.allow-unsigned-executable-memory` to true in the
`entitlements.node` plist let setup start. Keep this exception scoped to
Intel Node. Leave the app and other helpers unchanged. Recheck both architectures
when changing Node or the signing inputs.

Before packing, run `"$SIGNED_PAYLOAD/node" -p 'process.arch + " " + process.version'`
on the signed payload for each target. Expect `x64` on Intel and `arm64` on Apple
Silicon. A failure here means fixing the signing input and rebuilding the
payload before sealing it. Never patch an installed app.

Then test the actual packaged resources. Desktop 0.5.5 also had a separate
failure on a clean computer. Setup launched the daemon entry point, which
already needed a pairing. The desktop must start `lucidity/bin/lucidity.js
updates setup CONFIG --app`. An existing profile can hide that mistake.

Run the packaged setup check **after catalog enrollment and before publishing
desktop downloads**. During 0.5.6 testing, the app launched successfully but
fresh setup reported `Setup exited.` while the signed catalog still lacked
daemon 0.17.1. The setup CLI checks the complete release declaration against
the live catalog even when the installer includes the runtime. Verify the
hosted archives, sign and publish the catalog, then check both catalog domains
and retry with an empty home. A version match on npm alone is insufficient.
If setup still exits, capture the child's stderr in an isolated test profile.
Keep the stdout session token private.

From the matching checkout's `apps/desktop`, set `APP` to the absolute path
of the candidate `Lucidity Build.app`. Run this with the workspace dependencies
installed and shared built. It prepares the bundled runtime in a temporary
home and closes the session before pairing or starting a service.

```sh
(
  set -eu
  export PAYLOAD="${APP:?Set APP to the candidate .app}/Contents/Resources/daemon-setup"
  test -f "$PAYLOAD/runtime.tgz"
  test_home=$(mktemp -d /private/tmp/lucidity-setup.XXXXXXXX)
  trap 'rm -rf "$test_home"' EXIT
  HOME="$test_home" node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import setup from './src/daemonSetup.ts'
const { HOME, PAYLOAD } = process.env
const { platform } = JSON.parse(readFileSync(PAYLOAD + '/manifest.json', 'utf8'))
assert.match(platform, /^darwin-(arm64|x64)$/)
const installer = new setup.DesktopDaemonSetup({
  payload: PAYLOAD, target: platform, apiUrl: 'https://api.lucidity.build',
  retained: HOME + '/retained', managed: HOME + '/managed',
  view: () => ({ auth: 'signed-out', connected: false, presence: null }),
})
await installer.withSession(async call => {
  assert.equal((await call('state')).existing, false)
  console.log('Fresh setup opened on', platform)
})
JS
)
```

Record the commit, setup manifest digest, host architecture and result.
This check passed on the Apple Silicon Mac mini under Rosetta with desktop
`0e7d38b1`, daemon 0.17.0 and setup manifest SHA-256
`a2a02015636c443cd47741d49b276e0be10a6558d9f519706714276cbbe99ace`.
Physical Intel, authenticated pairing and background startup need separate
checks. Private Intel previews may skip notarization. Public Mac builds
still require signing, notarization and release approval.

## Current bundled Mac checkpoint, 26 November 2026

The Apple Silicon candidate from `68f89eaa` includes the complete daemon payload
and passed Apple notarization, Gatekeeper and an isolated DMG install-copy
launch/quit/relaunch check. See the [current daemon delivery checkpoint](daemon-updates.md#current-checkpoint-26-november-2026)
for exact artifacts, checks and the remaining production catalog/enrollment
blocker. This candidate is not published and does not establish authenticated
setup or an N-to-N+1 upgrade. The retained Intel and Windows candidates below
predate this complete bundled payload.

## Previous native candidate checkpoint, 23 November 2026

Candidate `a8b70e37a503754bb959f33145fd5f881d00c03d`, tree
`89ed7a5687aa9e9c166f19309a1c2d7ffed2f8e3`, builds desktop 0.1.2 with Electron
42.5.0. PR [#658](https://github.com/opencore-x/lucidity/pull/658) merged into
`dev` at `3fe156a3`; further acceptance and Store updater changes are in
[#662](https://github.com/opencore-x/lucidity/pull/662). Later test/documentation
commits do not change the source identity of these retained artifacts.

- Apple Silicon: distribution-signed DMG and ZIP built; the app passed Apple
  notarization, `codesign --verify --deep --strict`, `xcrun stapler validate` and
  `spctl --assess --type execute` (Notarized Developer ID).
- Intel Mac x64: matching distribution-signed/notarized DMG and ZIP built after
  disk space became available. App signature, stapled ticket and Gatekeeper
  passed. Signed-out launch, normal quit and same-version profile persistence
  passed under Rosetta on the Mac mini. The first 15-second renderer probe timed
  out; the bounded 90-second retry passed. Physical Intel testing remains open.
- Windows x64: unsigned NSIS acceptance installer built on Windows. Desktop
  types, 333 tests (one existing Windows skip) and all 12 installer tests passed.
  Commit `571d24ad` subsequently removed that skip; its focused real-shell
  capability-recovery/lost-acknowledgement test passed on both Mac and Windows.
- All three candidates passed signed-out launch, normal quit, and same-version
  relaunch preserving a file marker and browser storage in isolated profiles.
  This does not establish login retention, N-to-N+1 upgrade, installer execution,
  active AI work, reboot or visual correctness. The hidden Windows screenshot
  attempt timed out; text-based renderer checks passed on retry.
- Every file listed in all three `artifact.json` receipts passed SHA-512 verification.
  Each installer payload audit checked 114 allowlisted application files.

Mac outputs are under
`apps/desktop/release/macos-{arm64,x64}-0.1.2-89ed7a5687aa9e9c166f-installer`.
Windows outputs remain on the Windows machine under
`%LOCALAPPDATA%\LucidityAcceptance\native-a8b70e37\source\apps\desktop\release\windows-x64-0.1.2-89ed7a5687aa9e9c166f-installer-unsigned-test`.
Local logs/receipts are `.context/mac-installer-a8b70e37.log`,
`.context/native-a8b70e37/mac-launch`, `.context/mac-x64-installer-a8b70e37.log`,
`.context/native-a8b70e37/mac-x64-launch`, and
`.context/windows-transfer/{build-native-a8b70e37.log,launch-native-a8b70e37-retry.log,artifact-a8b70e37.json}`.

No installer was published or installed over the user's app. The user requested
that large local jobs be skipped when Mac disk space is insufficient, then freed
space for continued work. About 12 GiB remained after Intel packaging. Continue
Windows acceptance and production feed/trust preparation. Stable release still
requires trusted Windows delivery, physical Intel and real account/install/upgrade
acceptance, and exact-candidate release approval.

New Desktop installers publish in [opencore-x/lucidity](https://github.com/opencore-x/lucidity/releases). The [historical distribution repository](https://github.com/opencore-x/lucidity-releases/releases) retains its tags, installers and update metadata through 0.7.0. Its old Mac and Windows tester feeds stay pinned to their last releases.

The first source-repository release must be newer than 0.7.0. Installed legacy Macs check `opencore-x/lucidity-releases/releases/latest/download/`, and Windows testers check `opencore-x/lucidity-releases/releases/download/windows-tester/`. Those packaged URLs cannot discover the first new build. Ask existing users to download and install it once over the existing app for their platform and channel. Keep the Windows tester installer identity and profile. Verify the in-place install and profile retention on both Mac architectures and Windows before distribution. New installs use the source repository for subsequent updates. Verify an actual update from one source-repository build to a newer one before claiming automatic updates work across the new feed.

Deploy the website discovery change before publishing the first new installers. The website offers the verified historical 0.7.0 downloads until each new feed answers, and retains the last valid link per platform through feed outages. Keep those historical client IDs supported in the signed catalog while users migrate and while the installers serve as rollback downloads. Rollback to a historical build requires its versioned installer and native acceptance with the existing profile. After both versions are in the source repository, use the previous Mac release or the verified Windows tester feed backup to stop offering a bad update. Those feed changes do not downgrade an already-updated app.

This checkout licenses Lucidity-owned code under MIT. The [license audit](license-audit.md) records third-party terms and earlier release licensing. Public npm 0.9.6 and the retained notarized candidate still contain the previously distributed AGPL daemon source under its original terms. Release packaging stages compiled output and preserves third-party notices. Rebuild and revalidate a new version before publication.

The stable app checks at startup, after wake and every 15 minutes. These checks discover updates. Choose Download to start the offered version, or Later to skip the download. After staging, choose Restart to update or Later to install on normal quit after the existing draft-save handshake. Reopen a dismissed offer from Check for Updates or Settings → Computer. Closing the desktop does not stop the independently installed computer agent. Checks fail without closing the app; development sessions and unpacked acceptance bundles do not enroll in updates. Windows session-end disables on-quit installation because the OS can terminate an installer during shutdown. Test the next ordinary launch/quit before claiming that recovery works on Windows.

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

The command requires committed source, retains its commit/tree identity, and refuses to overwrite an existing output. macOS produces DMG and ZIP (the updater needs ZIP); Windows produces a per-user NSIS installer. Neither command publishes a release. Mac distribution packaging uploads the signed app, including any bundled daemon payload, to Apple's notarization service for scanning; this does not list or host it in the App Store. For local acceptance without a trusted identity, append `--unsigned-test`, which disables Mac notarization and its upload. These artifacts are labelled test-only and are not release approval. A Mac ad-hoc signature does not establish downloadable-app trust or working Squirrel updates. Distribution requires Developer ID signing/notarization on Mac and an explicit Windows signing decision. The default Windows distribution build requires `LUCIDITY_WINDOWS_PUBLISHER`; unsigned Windows acceptance may be blocked by OS policy. Do not disable Windows protections to make a test pass.

The computer agent stays compressed in installed desktop resources until local
setup starts. Remote desktop use only needs the small setup inventory. The
installer reports loose runtime and archive sizes independently of the final
artifact size. See [desktop setup resource packaging](daemon-updates.md#pack-the-desktop-installer-resource).

For Mac distribution, use the Keychain profile `lucidity-desktop-notary` after verifying it authenticates with `xcrun notarytool history --keychain-profile lucidity-desktop-notary`. The profile authenticated on 23 November 2026, superseding the 21 November missing-profile report. Use `APPLE_KEYCHAIN_PROFILE=lucidity-desktop-notary corepack pnpm --filter @lucidity/desktop package:installer darwin arm64` (or `x64`). A complete Apple API credential set or Apple ID/app-specific-password/team set is also supported. If credentials need replacing, enter them locally with `xcrun notarytool store-credentials "lucidity-desktop-notary"`; never put them in repository files. The packaging entry point rejects missing or incomplete credentials because the pinned builder can otherwise skip notarization with only a warning. Authentication and a working Developer ID identity are prerequisites, not proof that a particular app has passed notarization; verify the resulting app's stapled ticket and Gatekeeper assessment.

Each OS/architecture has its own metadata filename (`stable-win32-x64.yml`, `stable-darwin-arm64-mac.yml`, `stable-darwin-x64-mac.yml`). These are variants of one stable channel. Upload all validated variants into the same draft GitHub release before making it latest; otherwise a platform can lose its feed. Artifacts and metadata named in `artifact.json` must be uploaded together, including blockmaps. Version numbers must increase for updates; changing only a Git tree does not create an upgrade. Publish only after the exact candidate passes [prerelease approval](development-workflow.md) and native installation acceptance. Updates to a supported version also require real N-to-N+1 acceptance. Enroll each immutable desktop release ID in the daemon compatibility catalog before delivery. An unsigned test may override its baked feed with `LUCIDITY_DESKTOP_TEST_FEED` (HTTPS only); distribution builds refuse that override.

ASAR is packaging, not encryption. The installer stages only bundled output, application assets and build metadata. Main/preload bundles are minified for identified builds; renderer/worker bundles use production minification with source maps disabled. Main output is cleaned before each build so deleted modules cannot survive into a package. The final archive audit allows only known payload paths and rejects source maps, source/test files, loose dependencies and common credential formats. Content scanning is a backstop, not proof that every possible secret is absent. Keep secrets and privileged authorization on the server, preserve third-party license notices, and audit the separate daemon archive too. Anyone who receives executable JavaScript can inspect it.

Installers enable Electron's [ASAR integrity validation](https://www.electronjs.org/docs/latest/tutorial/asar-integrity) and load application code only from the validated ASAR. The pinned builder embeds the header hash and applies the [fuses](https://www.electronjs.org/docs/latest/tutorial/fuses) before OS signing. Electron's Node CLI mode, `NODE_OPTIONS`/`NODE_EXTRA_CA_CERTS` handling and Node inspector arguments are disabled; the desktop does not use those features. These settings detect modification and reduce injection paths; they do not encrypt source. Unsigned Windows builds still lack trusted publisher verification.

Run `corepack pnpm --filter @lucidity/desktop test:installer-security NEW_OUTPUT_DIRECTORY` on macOS and Windows. It builds only a disposable fixture, reads the actual binary fuse values, confirms normal execution with injection/debug options present, then requires modified ASAR bytes and a loose-app fallback to fail. It refuses an existing output directory, records logs and a receipt, restores its test archive, and never publishes or changes an installed app. Also smoke-test the full desktop with these settings. The local unpacked `package` command remains a developer acceptance artifact; it is not a hardened distribution installer.

Assemble the three native installer directories with `corepack pnpm --filter @lucidity/desktop release:assemble OUTPUT MAC_ARM64 MAC_X64 WINDOWS_X64`. Paths are relative to `apps/desktop` unless absolute. The assembler requires the same stable version, source commit/tree, Electron version and protocols, rejects unsigned test receipts, verifies every binary/blockmap hash and checks updater YAML against the actual files. It refuses incomplete platform sets and existing output directories. Only the named binaries, blockmaps and updater YAML are copied; source, build directories and private files stay outside the output. `downloads.json` supplies versioned installer links for the distribution page, and `SHA512SUMS` records the assets. Use the manifest's `desktop-vVERSION` tag when publishing. Assembly does not verify OS signatures or authorize publication: native install/upgrade checks and exact-candidate approval still apply. No upload is performed.

For an approved Mac-first release, use `corepack pnpm --filter @lucidity/desktop release:assemble --mac-only OUTPUT MAC_ARM64 MAC_X64`. This requires both Mac architectures and applies the same identity, metadata and checksum checks. The distribution page can use the resulting `downloads.json` to show the available Mac installers. Publish later Windows installers in a new verified release so earlier assets and checksums stay immutable.

Native acceptance uses an isolated desktop profile and disposable paired agent. Verify first launch/sign-in, pairing, saved drafts, normal quit, shutdown/reboot and Android continuation. For updates, also verify two versioned installs, failed downloads, preserved credentials and active work during the update. Test Apple Silicon, Intel Mac and Windows separately. Do not replace the running development agent while other sessions use it. Background agent rollout remains coordinated through task #524 and [daemon updates](daemon-updates.md), independently of this desktop updater.

**Mac 0.3.0 is the first supported install.** Its native acceptance starts with
a fresh profile on Apple Silicon and Intel. The first supported upgrade test
starts from 0.3.0 and is required before releasing its successor.


## Opt-in unsigned Windows tester channel

The **Desktop Windows tester staging** workflow builds **Lucidity Build (Tester)**
on standard GitHub-hosted Windows x64. It has its own NSIS identity, shortcuts, profile and
updater cache. It installs alongside Lucidity Build. Sign in once in the
tester app. It uses the `windows-tester` prerelease tag in `opencore-x/lucidity`
and `tester-win32-x64.yml`. Keep this
release marked prerelease and `--latest=false`. The old unsigned Lucidity Code
installer is not enrolled; testers must install this separate app once.

This is an explicitly opted-in, unsigned trial, not stable release approval.
Do not disable Windows protections. Signed stable distribution still requires the
three-target assembler and exact-candidate prerelease/native approval above.
Before updating the tester feed, run desktop types/tests, installer checks, payload
audit and native installation/launch against the committed candidate. Verify an
installed N-to-N+1 download and normal-quit upgrade, including preserved profile
data, before calling automatic updates working or inviting another tester.

Run the workflow on approved current `main` with `signing_run_id`,
`runtime_run_id` and the reviewed `catalog_keys_sha256` used for signing. The
successful hosted signing run must match that commit and runtime matrix. The
job verifies the archive bytes, finalizes the bundled Windows daemon payload,
builds the tester, then installs and launches it with an isolated signed-out
profile on the disposable VM. The smoke test checks the installed payload and
sign-in screen. Paired setup, profile retention and an actual upgrade still
require separate acceptance before publication.

The assets artifact contains the EXE, blockmap, tester YAML, versioned checksums
and a versioned manifest. Keep its matching evidence artifact, which contains
`checked.json`, the installer receipt and the hosted smoke result. Upload
binaries and versioned receipts first, verify GitHub's
asset digests, then replace `tester-win32-x64.yml` last. Retain older versioned
assets for clients with downloads in progress. The assembly command rejects
ordinary unsigned builds, other platforms and stable artifacts. It does not upload.
Never upload the source checkout or `win-unpacked` directory.

Increment the committed desktop version for each tester update. Preserve the
fixed tester feed and identity across versions. Keep native acceptance receipts
with the exact commit, installer hashes, before/after versions and tested profile
checks. A successful signed-out upgrade does not verify authenticated credential
retention or active-work recovery; report those limits separately.

## Microsoft Store preparation

The desktop skips its NSIS updater when Electron reports
[`process.windowsStore`](https://www.electronjs.org/docs/latest/api/process#processwindowsstore-readonly),
including when an old `app-update.yml` is present. Store delivery must manage
updates for that installation; this guard does not create a Store package.

The pinned electron-builder 26.18.0 supports APPX. Microsoft accepts both
[APPX and MSIX submissions](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements)
and signs Store-delivered packages after certification. Use the supported APPX
target without changing the packaging dependency or renaming an extension.

On Windows, convert an existing audited, stable unpacked candidate:

```sh
corepack pnpm --filter @lucidity/desktop package:store ABSOLUTE_WIN_UNPACKED IDENTITY_JSON NEW_OUTPUT_DIRECTORY
```

`IDENTITY_JSON` must contain exactly `identityName`, `publisher`,
`publisherDisplayName` and `packageVersion`. Copy identity fields from Partner
Center after reserving the app; a display name or business D-U-N-S number is not
the package publisher identity. The Store version is separate from the retained
application's semver: it has four numeric components, a nonzero major, each at
most 65535, and a reserved final component of zero. For example, the test package
uses `1.0.0.0` while retaining desktop `0.1.2` unchanged. Choose the production
version explicitly and increase it for subsequent Store submissions.

The command refuses tester payloads, existing output directories and output
inside the input candidate. It audits the ASAR, hashes the input tree, generates
Lucidity tiles, packages without signing or publishing, then verifies the actual
APPX identity and every embedded input file. It accounts for URI-encoded ZIP
entry names. `store-artifact.json` records source identity, input hashes and
packaging-script hashes; `acceptance.json` is written only after verification.
The verifier runs a PowerShell command body without modifying execution policy.
No certificate is imported and no application is installed.

The assigned Partner Center identity, daemon setup/permissions acceptance and
migration of the existing desktop profile remain required. Store certification,
signing and a real Store install/upgrade remain unverified. A synthetic acceptance
identity cannot be submitted as Lucidity's production identity.

Native Windows packaging passed on 23 November 2026 for the unchanged
`a8b70e37` desktop candidate, using `OpenCore.Lucidity.Acceptance`,
`CN=Lucidity Acceptance` and Store version `1.0.0.0`. The verified package is
`%LOCALAPPDATA%\LucidityAcceptance\store-appx-a8b70e37-v4\Lucidity-Store-1.0.0.0-x64.appx`,
SHA-256 `aed064c642dbba174992997731faa4a386124087d99d56bb5d32f4ac7ec34dd9`.
All 76 embedded input files matched their hashes; the manifest, four Lucidity
tiles, block map and absent package signature passed inspection. The combined
installer/Store configuration suite passed all 15 tests. The generic local pnpm
wrapper could not fetch registry signatures, so the same test files were run
directly with Node. Native packaging used the existing pinned Windows dependencies.
Log: `.context/windows-transfer/store-appx-a8b70e37-v4.log`. This is structural
package acceptance, not Windows installation or Store certification.

Review on 23 November found that the verifier checked listed application files
but did not reject unlisted application files or compare the complete package
with its recorded digest. It now verifies the recorded SHA-512/byte count and
requires an exact application-file inventory. Four synthetic Windows checks
pass: unchanged package, changed package digest, added application file and
changed expected file. The retained APPX above also passes again, including all
76 files. Logs are `.context/windows-transfer/store-verifier-native.log` and
`.context/windows-transfer/store-verifier-artifact.log`. The receipt is a local
build record, not an authenticated signature or Store certification.

## Publish verified desktop downloads

The **Desktop managed daemon input** workflow starts the hosted build from the
exact approved main source. Dispatch it on `main` with the matching Desktop
Prerelease run ID. It builds the managed npm archive on Linux and records a
short-lived Actions artifact. The run summary gives the run and artifact IDs.

From the same clean main checkout on a target build machine, build shared and
daemon, then fetch with a GitHub CLI session that can read Actions artifacts.
The fetch uses `tar` and `unzip` on Mac and Linux, and the system `tar.exe` on
Windows. Use absolute paths and the Node and npm distribution intended for
that target.

```sh
node scripts/desktop-release/managed-input.mjs fetch "$RUN_ID" "$ARTIFACT_ID" "$NPM_CLI" "$NEW_INPUT_DIR"
"$TARGET_NODE" apps/daemon/scripts/prepare-release-build.mjs \
  "$NEW_INPUT_DIR/prepare-release-build.json" "$BUILD_DIR/installations"
```

The fetch checks the exact workflow run and attempt, both archive digests, and
the Desktop Prerelease receipt again. The workflow and download do not use Apple
credentials. Continue with payload assembly and runtime verification before
signing the catalog or publishing downloads.

The **Desktop runtime inputs** workflow accepts that managed run and artifact
ID on the same approved `main` commit. It prepares Apple Silicon and Intel
inputs on `macos-26` and Windows x64 inputs on `windows-latest`. Each job
checks the pinned official Node archive against the committed SHA-256 and
checks the executing Node version and architecture before locked npm
preparation. Intel preparation uses Rosetta on the hosted Apple Silicon VM.

Each artifact contains `inputs.tgz` and `runtime-input.json` for the matching
target. Before use, verify that the three artifacts come from the same
successful workflow attempt on the approved source. Check each GitHub
artifact digest and the input tarball SHA-256 in its receipt. Use the
extracted `lucidity/`, `npm/`, `node` (or `node.exe`), and
`node-LICENSE` as the four file inputs to
[setup assembly](daemon-updates.md#assemble-the-desktop-setup-payload).
Supply the reviewed bootstrap metadata with the same managed release
declaration. Mac signing, runtime archive assembly and finalization follow
that step.

### Hosted Mac signing

The **Desktop hosted signing** workflow prepares signed and notarized Mac
installers on `macos-26`. This is a manual workflow on current `main` with
Desktop Prerelease approval. It verifies all three immutable runtime inputs
from the same successful workflow attempt, packs the Windows archive on native
Windows, and uses the `desktop-release` approval environment for the Mac job.
It stages artifacts for release verification. Catalog enrollment and
publication use their existing separate gates.

After reviewing this workflow, configure these secrets **only** in the
`desktop-release` GitHub environment.

| Environment secret | Value |
| --- | --- |
| `DESKTOP_DEVELOPER_ID_P12_BASE64` | Single-line base64 of the exported Developer ID Application `.p12`, including its private key |
| `DESKTOP_DEVELOPER_ID_P12_PASSWORD` | The exact export password for that `.p12` |
| `DESKTOP_NOTARY_P8_BASE64` | Single-line base64 of the original App Store Connect team API `.p8` |

Set these **variables** in the same environment.

| Environment variable | Value |
| --- | --- |
| `DESKTOP_APPLE_TEAM_ID` | Ten-character Apple Developer Team ID in the Developer ID certificate |
| `DESKTOP_NOTARY_KEY_ID` | Ten-character key ID for the App Store Connect team API key |
| `DESKTOP_NOTARY_ISSUER_ID` | App Store Connect team issuer UUID |

On macOS, `base64 -i /path/to/file | tr -d '\n' | pbcopy` copies the
expected single-line value from a local file. The signing command imports
the certificate into a temporary Keychain and removes the exported
certificate and notarization key files from the runner after use.

Set the **repository variable** `DESKTOP_CATALOG_PUBLIC_KEYS` to the
reviewed JSON map of the existing internal catalog key IDs to Ed25519
**public** PEMs. The Windows job and Mac job use this same map with the fixed
internal channel, bootstrap feed, and Desktop API. Keep catalog signing
private keys out of the repository and this workflow. The committed Node
entitlements preserve the Intel-only executable-memory allowance.

When both prerequisite workflows have completed on the exact approved
`main` commit, supply the successful **Desktop runtime inputs** run ID as
`runtime_run_id`. Supply `catalog_keys_sha256` from the reviewed public
key JSON file. This prints the digest without printing the key map.

```sh
node --input-type=module -e 'import {createHash} from "node:crypto"; import {readFileSync} from "node:fs"; const keys=JSON.parse(readFileSync(process.argv[1],"utf8")); const sorted=Object.fromEntries(Object.keys(keys).sort().map(id=>[id,keys[id]])); console.log(createHash("sha256").update(JSON.stringify(sorted)).digest("hex"));' PATH_TO_REVIEWED_PUBLIC_KEYS.json
```

The run stages `desktop-signed-installers-<run>-<attempt>` with the public
installer assets, per-architecture installer receipts and `checked.json`.
It also stages `desktop-runtime-release-<run>-<attempt>` with all three
runtime archives, the managed source archive and the release declaration.
Resolve the artifact paths in `artifacts.json` to the downloaded files before
using the existing catalog tooling. Complete native install and upgrade
acceptance before distributing the installers.

### Publish staged release artifacts

Runtime archives are not GitHub release assets. Publish them to R2, pass the full
SHA-512 check and activate the signed catalog first, as described in
[runtime archives on R2](../infra/daemon-updates/README.md#runtime-archives-on-r2).

Once native acceptance passes and the signed catalog is live, run the following from the approved, clean main checkout with the shared and daemon packages built. Use the native packaging output for each channel. Keep its private `checked.json` beside the `assets/` directory. Pin `PRERELEASE_RUN_ID` to the run used for packaging. Supply the two public `assets/` directories, original private installer receipts (`artifact.json`), reviewed public Markdown notes for each channel and the bootstrap public key map. Windows notes replace the tester release body, so retain the unsigned warning and historical links.

```sh
node scripts/desktop-release/publish.mjs mac-only "$MAC_ASSETS" "$MAC_NOTES" "$PUBLIC_KEYS" "$ARM_RECEIPT" "$INTEL_RECEIPT"
node scripts/desktop-release/publish.mjs windows-tester "$WIN_ASSETS" "$WIN_NOTES" "$PUBLIC_KEYS" "$WIN_RECEIPT"
```

By default these commands check the local artifacts, exact main approval and both live catalogs without uploading. For an authorized release, repeat one command at a time with `--publish` last. Start with Mac. Use a single publisher. The command checks every uploaded size and SHA-256, rechecks approval and catalog before switching channels, then waits for the website.

Mac uses a draft at the exact approved main commit until the full set matches. The downgrade check considers published stable `desktop-vX.Y.Z` tags and the historical 0.7.0 floor. Once verified, the publisher marks that Desktop release Latest so the generic Mac updater can reach its metadata. Keep unrelated releases, including any GitHub releases for npm tags, at `--latest=false`. The first Windows tester is a draft prerelease at its approved main commit. Later builds keep that fixed channel tag and switch only the feed after uploading and verifying the versioned files from the new approved commit.

After an interrupted upload, rerun the same command with unchanged inputs. Matching uploads are skipped. A different versioned asset stops the run. If the Windows feed switch fails and the feed is missing, the command tries to restore its verified backup. On failure the printed temporary directory retains any backup. Verify the feed before retrying. A website timeout after publishing means check the cached links separately. No new build is needed just to refresh the page.
