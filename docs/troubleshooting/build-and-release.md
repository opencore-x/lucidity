# Build and release gotchas

Use the [hosted release workflow](../development-workflow.md) and the component runbooks for current release steps. The cases below are diagnostics for hosted jobs and their artifacts.

## CI and npm

### Desktop publication reports a conflicting tag without a release

Git tags can exist without GitHub releases. In the offline publisher fixture, a conflicting `windows-tester` tag let Mac become Latest before Windows failed. The publisher now checks both targets before writing and checks again before creating a draft. Inspect the exact tag and its peeled commit for annotated tags. A published Windows tester keeps its original tag across versions. Run `node --test scripts/desktop-release/publish.test.mjs` to verify that a conflict or failed lookup during preflight leaves both channels untouched.

### Windows publication lost the final GitHub response

The offline publisher fixture reproduced a second release edit after GitHub had already accepted the first. Follow the [publication recovery checks](../desktop-hosted-distribution.md#approve-installer-publication) before requesting another approval. On re-entry the publisher checks the visible prerelease, every expected asset including the feed, and the approved notes. A complete match skips the edit and still verifies the final release and website links.

### The Desktop catalog job timed out before reaching the origin

The [baseline job](https://github.com/opencore-x/lucidity/actions/runs/53126050322/job/164512452502) and [its retry](https://github.com/opencore-x/lucidity/actions/runs/53140805838/job/164558523498) both waited for temporary SSH access. The operator could not retrieve the fresh runner address from the logs API in time. A new runner gets a different address. Do not retry the same handoff or open SSH broadly.

After the [Worker cutover](../desktop-hosted-distribution.md#internal-catalog-cutover), check for the R2 response marker and compare both API URLs and the Worker before requesting approval. A transport failure can occur after the Worker commits. Both activation jobs now read all three routes once and finish only if the signed bytes and current approvals match. The fixture covers response loss before headers and during body consumption, plus failed writes and inconsistent readback. If the job exits without confirmation, review the live bytes and job evidence before requesting a fresh approval.

The loopback test uses Caddy 2.6.2 with a fixture origin. Removing all upstream headers with `header_up -*` closed the connection on that version. The explicit credential header removal passed the same test.

### The Windows baseline pairs a computer in the account but Desktop cannot verify it locally

The [Windows 0.7.0 Tester rehearsal](https://github.com/opencore-x/lucidity/actions/runs/52993160503/job/164080621936) completed sign-in, then timed out with `local-computer-mismatch`, `computer-setup: failed`, and `daemon-setup: idle`. Intel passed on the same rehearsal revision. Desktop setup verifies the saved `computer-id` and config owner, while the connection view gets its local identity from the daemon’s loopback editor endpoint. A paired account record can appear before the Windows scheduled task starts the daemon and publishes that endpoint.

Check `registration` for a missing versus different local identity and compare it with `saved-local-identity`, `daemon-connection`, and `computer-setup-reason`. `background-start-failed` points to the installer’s service start request, while `background-registration-timeout` means setup returned from service start and waited for the daemon. The original Windows run did not record these signals, so the underlying failure remains open. Keep the exact identity check and verify account cleanup separately.

The [timed scheduler probe](https://github.com/opencore-x/lucidity/actions/runs/53037293842/job/164227979994) isolated a Windows 0.7.0 startup failure to the `New-Object` step during automatic module discovery. Explicitly importing the stock Utility manifest let the same read-only inspection finish in 2.179 seconds. The current Windows scheduler inspection and registration scripts import that manifest from the Windows PowerShell executable’s module directory before using its commands. The hosted scheduler fixture checks the exact shared rehearsal allowlist against real task inspection, registration, identity refusal and cleanup.

The published Windows 0.7.0 installer still contains its original scheduler script. Use the [pinned Tester baseline](../desktop-native-acceptance.md#windows-072-tester-staging-preflight), currently Desktop 0.7.2 and daemon 0.19.2, for Windows readiness and upgrades. The signed-out PR check must install, verify the version and setup seal, launch, and remove that build on a clean login before spending a ticket. A pass still requires separate signed-in testing for actual scheduler registration and daemon startup.

If the EXE takes too long, check the elapsed time and presence of the binary, manifest and archive. A partial extraction cannot pass. If cleanup stalls, check the last reported phase. The current inventory uses System.Management directly. Repeating the obsolete CimCmdlets import cannot verify either process or service cleanup.

### The Windows Tester still has registry entries after silent uninstall

The [failed verifier](https://github.com/opencore-x/lucidity/actions/runs/53170601923/job/164655785620) passed signed-out launch, then saw four registry rows 1.23 seconds after starting uninstall. A [passing verifier](https://github.com/opencore-x/lucidity/actions/runs/53160649542/job/164623492687) finished the same registry check after 4.46 seconds. Those logs cannot distinguish an unfinished uninstall from permanent residue.

[NSIS normally relaunches a temporary copy](https://nsis.sourceforge.io/Docs/Chapter3.html). Waiting for the original process can return before that copy finishes. The verifier now runs one digest-checked copy in private scratch outside the app directory. The final unquoted `_?=` argument pins the app directory and disables the relaunch. Check for `Tester uninstaller exited successfully` within the 120-second uninstall limit, then verify zero registrations, no shortcuts, app directory, scoped processes or updater task, and complete scoped cleanup. Any residue blocks the receipt. Discard the runner without retrying uninstall or deleting registry keys.

### Windows upgrade verification fails after the baseline has paired

The offline upgrade fixture reproduces a replacement seal mismatch after the original Desktop has closed. The browser can sign out while Desktop detach remains unverified. Check the final observation stage for the seal failure and the separate `windows-account-cleanup` result. Follow [failed-run recovery](../desktop-native-acceptance.md#recover-a-failed-observation) before preparing another ticket.

### A Node-only job fails to locate pnpm before its first script runs

In [the Apple Silicon rehearsal](https://github.com/opencore-x/lucidity/actions/runs/52911022980/job/163808234998), setup-node found Node 22 and then failed to locate pnpm. The pinned action defaults to detecting the root package manager for caching. Set `package-manager-cache: false` in jobs using only Node built-ins. Check that the next hosted run reaches the script step.

### The Desktop baseline rehearsal times out while setup is still running

The [Intel rehearsal](https://github.com/opencore-x/lucidity/actions/runs/52987263613/job/164060748307) reported `computer-missing`, `preparing`, and `running` at its three-minute deadline. That deadline starts when Desktop opens local setup. It includes archive extraction, the installer's up-to-five-minute handoff, and Desktop's own registration wait. The rehearsal now gives the combined operation ten minutes within the 15-minute job. Verify managed daemon registration and account cleanup on the next protected run.

### Desktop refuses a ticket before approval or redemption

The Clerk Backend SDK returns `token` and `createdAt`. The runner expects `ticket`, `issuedAt` and `expiresAt`. Offline fixtures reject the raw response, mismatched users, expired windows and invalid time units. Use the [off-runner converter](../desktop-native-acceptance.md#prepare-a-ticket-off-runner) and check the remaining seconds reported just before redemption. If the window has expired, confirm cleanup and mint a new ticket for a fresh dispatch.

### Brand PNGs can differ slightly when regenerated on macOS and Linux.

The first
automatic 0.2.1 beta run failed the byte-for-byte image check even though the
artwork was correct. Decoding found one-level color rounding in 27 of 3,145,728
icon channels and 3 of 12,288 favicon channels. `brand:check` now compares decoded
pixels, allowing a one-level difference in at most 0.1% of channels while requiring
exact dimensions, channel counts, and alpha. Cloud validation also verifies that
visible pixel changes, palette shifts, resizing, and added alpha fail the check.

### A passing local npm install does not prove the global CLI installs.

Our first
portable 0.2.0 archive passed local installation on all three desktop platforms,
but `npm install -g` left empty external dependency directories and the daemon
could not load. Moving external dependency declarations to the public manifest
fixed imports, but npm's global bundle loader then lost optional flags and fetched
foreign-OS provider binaries too. Private libraries now ship under `vendor/` as
local file dependencies, avoiding that loader. The public manifest owns external
dependencies; MCP's separate Zod 3 uses a private package-import mapping. Source
workspace manifests keep their normal dependencies. Package CI must exercise both
local and global installs, including absence of foreign-OS provider binaries.

### `pnpm install` can rewrite hundreds of lockfile lines when you only added one workspace dependency.

On 2026-09-25 adding `@lucidity/shared` to `packages/decisions` came back as 935
changed lines in `pnpm-lock.yaml`, all peer-resolution hashes, with the same package versions
on both sides, after a warning that `pnpm.overrides` and `pnpm.onlyBuiltDependencies` in
`package.json` are no longer read. The Homebrew `pnpm` here is 11.x and hands off to the pinned
10.28.1, and something in that handoff re-resolves without the overrides. It went into a commit
before anyone noticed. Check `git diff --stat pnpm-lock.yaml` before committing any install;
for a new workspace link, keep the old lockfile and add the three-line importer entry
(`specifier: workspace:*`, `version: link:../shared`) by hand.

### The daemon's npm archive can ship modules that were deleted from source.

`tsc` never removes output for a file that no longer exists, and `pack:npm` copies `apps/daemon/dist` as it finds it. The first 0.9.0 archive on 11 October 2026 carried `dist/coding/conduct.js` and 17 other files from modules deleted that day; nothing imported them, so both `verify:npm` runs passed. After deleting or renaming daemon or shared source, remove `apps/daemon/dist` and `packages/shared/dist` before packing, rebuild the speech helper (its binary lives under that `dist`), and list the archive for the old names.

### Every GitHub Actions job failing in three seconds is the account's billing, not the change.

The annotation reads "recent account payments have failed or your spending limit needs to be increased". Seen on 10 October 2026 on #450 and on #449 the day before. Run `pnpm exec turbo run check-types lint`, then each package's tests on its own. Running every package's tests together timed out six daemon and three MCP test files that pass alone, so a combined failure there is load, and `workflowCrash.test.ts` does it even within the daemon suite.

## Expo builds and submission

### A successful `expo export:embed --config` can still use the default Metro config.

Expo CLI 57.0.23 accepts the argument but drops it before creating and loading Metro. A native acceptance bundle therefore compiled with its development sign-in hook removed even though the wrapper recorded the intended override. Verify the selected module in the source map and emitted bundle, not just the wrapper configuration or successful export. The context-only acceptance builder loads the override through the actual Metro config module instead.

### EAS can produce a signed app after Expo Doctor fails.

The first 0.2.0 pilot
builds compiled with Expo 57.0.8 / React Native 0.86.0 while Doctor reported the
Hermes V1 memory regression affecting Reanimated/Worklets. We only inspected that
phase after submitting the builds. Run Doctor before requesting release builds
and inspect its failures separately from build success. Expo 57.0.9 / RN 0.86.2
or newer includes the memory fix; the pilot now uses Expo 57.0.21 / RN 0.86.3.
Runtime changes require new native builds; an OTA update cannot replace Hermes.

### An EAS build number can differ from the signed binary's number.

With local version
management, the CLI recorded 1178 from Git while the cloud archive contained
`CFBundleVersion=1`: uploaded sources had no Git history, and app config fell back to
1 on reevaluation. EAS now owns cloud build counters and increments production/pilot
builds remotely. Local Xcode/Gradle scripts retain their Git-derived numbers. Check
Info.plist or APK metadata in the artifact; dashboard metadata alone is insufficient.

### A successful iOS archive can still fail at signing or export.

Read the exact signing error in the hosted build. Confirm the EAS profile, signing identity and
provisioning profile for the target app ID. Use the [guarded mobile release workflow](../development-workflow.md#api-native-mobile-and-ota-releases)
for distribution and follow the protected credential setup in the workflow.

### A release archive dies in `[CP] Copy XCFrameworks` for RNAudioAPI with `rsync ... ffmpeg_ios/ libavcodec.xcframework/ios-arm64/*: No such file or directory`.

react-native-audio-api downloads
its prebuilt ffmpeg in its podspec's `prepare_command`, and CocoaPods skips that for autolinked
`:path` pods, so any fresh `node_modules` lacks the frameworks. The same log shows clang "Failed
frontend command" for RNGestureHandler; those are compiles cancelled by the failure, not errors.
Fix: run `scripts/download-prebuilt-binaries.sh ios` in the package directory the app's symlink
points to (or copy `common/cpp/audioapi/external/` from a checkout that has it), then `pod install`.

### Deleting `apps/mobile/ios/build` to free space breaks the next archive with `Build input file cannot be found: .../ios/build/generated/ios/ReactCodegen/...`.

That directory holds React
Native's codegen output, written by `pod install`, not only build products. Re-run `pod install`,
or delete just `ios/build/Lucidity.xcarchive` and `ios/build/export` next time.

### An Android build can fail with `Skia prebuilt binaries not found` even though Skia is installed.

Skia 2.6.2 stores the binaries in separate platform packages; its postinstall copies them into
`@shopify/react-native-skia/libs`. A fresh release checkout on 27 September had the Android
package but lacked that copy. Run Skia's `scripts/install-libs.js`, or for an Android-only build
copy the installed `react-native-skia-android/libs` into Skia's `libs/android`. The latter avoids
copying Apple frameworks on a nearly full disk. Do not change dependency versions to fix this.

### An EAS production build can still contain a Clerk development key.

Store distribution and
authentication environments are independent. Both `lucidity.my/connect-computer` (served by
the API) and the mobile bundle must select the same live Clerk instance. `app.config.ts` now
rejects `APP_ENV=production` without `pk_live_`; remember its root `.env.production` override
when running EAS locally. Clerk imports get new IDs, so preserve Lucidity UUIDs with the
explicit `legacy_clerk_id` mapping, never automatic email linking. See
`docs/clerk-production-cutover.md` for the temporary verifier and deployment order.

### EAS Android speech builds can fail looking for `android-37`.

The Parakeet module hard-coded compile SDK 37 although the Expo app and cloud image use SDK 36. Let `expo-module-gradle-plugin` inherit the app's SDK version. The pinned speech AAR contributes only JNI binaries, so it does not require the upstream Kotlin facade's compile SDK.

### EAS manual signing rejects Xcode-managed Watch profiles.

Uploading an existing Xcode App Store profile can pass EAS local validation and still fail the cloud archive with “signing settings require a manually managed profile.” Run `eas credentials:configure-build --platform ios --profile testflight` with the Apple ID session to create manual App Store profiles for the Watch app and complications, reusing the existing distribution certificate. The saved App Store Connect API key could not create these profiles; the Apple ID password already in Keychain renewed the expired session without another user login. Verify `IsXcodeManaged` is false before rebuilding.

### EAS Submit does not inherit the build profile's environment.

A verified production build ID still caused credential lookup for `com.lucidity.app.dev` when Submit evaluated `app.config.ts` without `APP_ENV=production`. Set the production environment explicitly for submission and confirm the credential lookup names `com.lucidity.app`; use the exact verified build ID. On 6 October 2026, EAS also rejected the optional `--what-to-test` / changelog field because that submission feature required an Enterprise plan. Omitting that optional field allowed the normal submission; no plan upgrade or new build was needed.
