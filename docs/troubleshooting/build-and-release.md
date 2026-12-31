# Build and release gotchas

Use the [hosted release workflow](../development-workflow.md) and the component runbooks for current release steps. The cases below are diagnostics for hosted jobs and their artifacts.

## CI and npm

### The Windows baseline pairs a computer in the account but Desktop cannot verify it locally

The [Windows 0.7.0 Tester rehearsal](https://github.com/opencore-x/lucidity/actions/runs/52993160503/job/164080621936) completed sign-in, then timed out with `local-computer-mismatch`, `computer-setup: failed`, and `daemon-setup: idle`. Intel passed on the same rehearsal revision. Desktop setup verifies the saved `computer-id` and config owner, while the connection view gets its local identity from the daemon’s loopback editor endpoint. A paired account record can appear before the Windows scheduled task starts the daemon and publishes that endpoint.

Check `registration` for a missing versus different local identity and compare it with `saved-local-identity`, `daemon-connection`, and `computer-setup-reason`. `background-start-failed` points to the installer’s service start request, while `background-registration-timeout` means setup returned from service start and waited for the daemon. The original Windows run did not record these signals, so the underlying failure remains open. Keep the exact identity check and verify account cleanup separately.

The [next Windows run](https://github.com/opencore-x/lucidity/actions/runs/53007326757/job/164128190423) verified the saved identity and reported `background-start-failed` with the daemon offline. The hosted Windows setup fixture uses the real start-background request and scheduler with a synthetic runtime and signed fixture catalogs. It checks that the request refuses an unapproved policy, can retry with an approved policy, launches the fixture supervisor, and restores the scheduler to its original empty state. Signed-in acceptance still requires the installed app and managed daemon to pair and open the workbench.

The published Tester probe checks the pinned installer and uses its bundled CLI, public catalog, and the hosted runner’s user and paths. It prepares the runtime and inspects the native task after registration. The isolated probe blocks the task launch and permits only an unauthenticated read of the public catalog. `task-launch-boundary-reached` therefore verifies the startup path through registration. Native launch with the signed-in profile and daemon readiness still need protected acceptance.

In the [pinned Tester probe](https://github.com/opencore-x/lucidity/actions/runs/53018777870/job/164166503563), catalog reads and identity lookup succeeded. The first Task Scheduler inspection timed out at 15,027 ms before registration. Runner and bundled Node reproduced the timeout using the same restricted environment and canonical home. The [ordinary Windows fixture](https://github.com/opencore-x/lucidity/actions/runs/53018778011/job/164166503957) reached supervisor launch and restored the scheduler slot under the default runner environment.

In the [same-run comparison](https://github.com/opencore-x/lucidity/actions/runs/53021513545/job/164175666102), adding only `USERDOMAIN` let the pinned CLI register a task and reach the launch stop. This took close to the scheduler timeout and did not reproduce in the [next pinned run](https://github.com/opencore-x/lucidity/actions/runs/53023388491/job/164181843460), where the `PSModulePath`-only read-only control completed inspection in 293 ms.

The shared Windows launcher sets `PSModulePath` to the canonical Windows PowerShell system modules directory beneath `SystemRoot`. The probe compares it with the restricted baseline and reports inspection timings. It requires each expected scheduler inspection to succeed within its existing 15-second command deadline and the app's startup request to reach the launch guard within its 60-second deadline. It checks that the registered task is idle, then runs the bundled Node control after removing the task and before deleting the disposable profile. Verify actual task launch, pairing and the workbench through genuine signed-in acceptance. [Windows PowerShell module path documentation](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_psmodulepath?view=powershell-5.1)

If startup stops before the pinned CLI opens, check the hosted read-only preflight first. It times the existing encoded task-absence command under the standard runner environment and the shared launcher environment. Phase markers cover script entry, COM object creation and connection, folder and registered-task enumeration, running-task enumeration, and JSON output. Module autoload time appears in the command that triggers it. A timeout leaves the last started phase visible. The probe still requires a positive task-absence check in the sanitized environment before it can register anything.

If COM creation stalls, compare explicit import of the stock Utility module with the stock command in the same hosted job. In the [passing pinned probe](https://github.com/opencore-x/lucidity/actions/runs/53034890038/job/164220022721), the system-module-only inspection timed out and an explicit Utility import shortened COM creation to 27 ms. The comparison narrowed the candidate to the machine group. It passed the original task-absence check and let the pinned CLI reach the launch guard in 47.820 seconds. The rehearsal and pinned probe now use that same fixed machine group with the system-only module path. Before installing the Tester and again before using its CLI, the job requires the original unmodified task-absence command to succeed in that environment. The standard runner environment is used only for the read-only comparison.

### A Node-only job fails to locate pnpm before its first script runs

In [the Apple Silicon rehearsal](https://github.com/opencore-x/lucidity/actions/runs/52911022980/job/163808234998), setup-node found Node 22 and then failed to locate pnpm. The pinned action defaults to detecting the root package manager for caching. Set `package-manager-cache: false` in jobs using only Node built-ins. Check that the next hosted run reaches the script step.

### The Desktop baseline rehearsal times out while setup is still running

The [Intel rehearsal](https://github.com/opencore-x/lucidity/actions/runs/52987263613/job/164060748307) reported `computer-missing`, `preparing`, and `running` at its three-minute deadline. That deadline starts when Desktop opens local setup. It includes archive extraction, the installer's up-to-five-minute handoff, and Desktop's own registration wait. The rehearsal now gives the combined operation ten minutes within the 15-minute job. Verify managed daemon registration and account cleanup on the next protected run.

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
