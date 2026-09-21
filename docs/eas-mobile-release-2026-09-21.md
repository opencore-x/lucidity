# Mobile and computer release — 21 September 2026

The owner requested merging the habit/Automations changes, EAS cloud builds for
Android and TestFlight, a local daemon rebuild, and the npm publication last.
The user subsequently authorized a local iOS build and TestFlight submission,
with disposable build/cache cleanup as needed, to work around the cloud quota.
That instruction supersedes the earlier cloud-only restriction.

## Release preparation

- PR #353 includes main through #352 and the Automations branch from #351.
- Mobile version: **0.2.6**. Android profile `play-internal`; iOS `production`.
- Both resolved profiles use the production API and live authentication. Android
  retains local Notes and runtime `3`; iOS enables iCloud and runtime
  `6-icloud-journal-quick-capture`.
- Computer package: **@opencorelabs/lucidity 0.4.0**, with matching daemon and MCP
  versions. The public registry previously held 0.3.0.
- The speech helper builds locally. Its nested `.gitignore` previously excluded
  the executable from the npm archive; packing now excludes that ignore file,
  ships the corresponding Swift source/pinned dependency/licence notices, and
  verifies native startup with an invalid-model request that downloads nothing.
- The shared hosted database migrations 0041–0043 were explicitly approved and
  applied earlier in this session. Colour/icon saves and readback passed through
  the local API. No personal Journal migration was performed.

## Validation

- 1,022 tests passed: shared 84, runtime 178, daemon 292, mobile 238, API 208,
  MCP 13 and Notes 9. The API suite used a disposable local PostgreSQL database.
- Package builds and mobile type checking pass. Mobile ESLint has no errors;
  its 144 existing warnings remain. Preview Metro configs now declare Node's
  `__dirname` global so they no longer fail lint.
- The habit native flow previously passed at normal and largest accessibility
  text sizes, including Mark today/Marked today, editing, icon/colour saves,
  day selection and shared Daily rhythm data.
- Expo Doctor: 17/21 checks pass. Its failures concern the existing local EAS CLI
  dependency, direct config-plugins import, suggested package updates and duplicate
  modules found through this worktree's dependency links into the old main install.
  The lockfile contains Expo 57.0.21 / RN 0.86.3, not the obsolete versions Doctor
  found through those links. EAS installs from the lockfile; no native folders,
  node_modules or private environment files should be uploaded. Inspect cloud
  Doctor/build output separately from build success.
- GitHub CI and npm package jobs did not start: GitHub reports failed account
  payments or a spending limit. This is infrastructure failure, not passing CI.
  Local validation is recorded separately; cross-platform package CI is unavailable.

## Account status at preparation

- EAS Free: Android 10/15 used; iOS 15/15 used. iOS cloud capacity resets on
  1 October 2026. The owner was asked to enable paid capacity or hold iOS; no
  subscription purchase is authorized. The subsequent user instruction authorizes
  local iOS building instead of waiting for quota.
- npm publishing authentication returned HTTP 401. Browser reauthentication was
  started. Do not claim publication until registry integrity and fresh installation
  of the published version are verified.
- Render's `lucidity-api` automatically deploys commits to main. Verify the merged
  commit is live before treating the production mobile release as ready.

## Merge and production verification

- PR #353 merged as `45a8f2e62879a7cf79bc0b5ac530f9912c64a1b5`; PR #351 is
  also marked merged. The merged tree exactly matches the tested release head
  `8600137ab14fbcb71ee3d194698a9b218bf82c18`.
- Render deployment `dep-dao5p3ss728c73bcro00` is **live** on that commit.
- Authenticated production Card Studio readback returns **200**, with all three
  habits exposing saved colours and icons. The first probe reached the outgoing
  old deployment and returned a preferences-schema error; the new deployment
  resolves it without changing saved preferences.
- Local daemon **0.4.0** was rebuilt (including the native speech helper) and
  restarted through `my.lucidity.daemon`. Loopback health passes, a single daemon
  owns port 4849, and its hosted connection advertises Automations and speech.
  All six automation definitions match the pre-restart snapshot; Deck designer
  remains paused. No automation runs were active when restarted.
- The existing phone Metro/API processes remain available. The initial Android
  phase used cloud builds; the subsequently authorized local iOS build is below.
  The disposable test database was stopped/removed. Approximately 3 GiB was free
  after the Android phase; subsequent iOS cleanup restored approximately 7 GiB.

## Android cloud release

- Mobile **0.2.6 (1192)**, source `45a8f2e62879a7cf79bc0b5ac530f9912c64a1b5`.
- [EAS build](https://expo.dev/accounts/ankitsejwal/projects/lucidity/builds/e9b5bca4-786b-480a-966c-b6c6446562d2): **FINISHED**.
- [Automatic Play submission](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/c657c248-59cc-45a8-8c99-c92abe73e0a7): **FINISHED**, existing internal track,
  release status `COMPLETED`. Google Play upload completed at
  **2026-09-20 22:40:13 UTC**. Physical Android installation is not verified.
  This is not public production rollout.
- Cloud Expo Doctor passes **18/21** checks: no duplicate native dependencies.
  Remaining findings are local EAS CLI/config-plugins dependencies and suggested
  package updates. These are recorded separately from eventual build success.
- Downloaded AAB: **78,850,553 bytes**; ZIP integrity and JAR signature verification
  pass. SHA-256: `5f0c9eca47db4c3507630dcec81fab7b341ec033ab490c75c756476c3b098333`.
- Creation, build status, build log and submission status receipts use the prefix
  `/private/tmp/lucidity-release-android-`.

## Computer package

- Prepared archive: `dist/npm/opencorelabs-lucidity-0.4.0.tgz`, **1,321 files**,
  **4,838,436 bytes**. Fresh global and local installations under Node 22 pass,
  including the packaged native speech helper, provider binaries, Codex RPC,
  34 MCP tools, standalone registration and configuration preservation.
- Publication is still pending npm reauthentication and the final release step.
  Publish this verified archive, then run `npm run verify:npm -- --published`
  under Node 22 to compare registry integrity and test a fresh registry install.
- iOS 0.2.6 (1193) is now `VALID` / `IN_BETA_TESTING`; see the local build
  and submission receipt below.


## Preserved release artifacts and remaining actions

Artifacts and logs are saved in
`~/.lucidity/releases/0.2.6-eas-2026-09-21/`, including the AAB, verified npm
archive, IPA, Xcode archive/dSYMs, pack report, checksums, cloud receipts,
App Store Connect status and installation logs.

- The user authorized a local iOS build on 21 September. The build uses the
  merged product source, `production` profile and existing TestFlight destination.
  Cloud quota remains exhausted; a plan purchase is unnecessary for this route.
- Renew npm authentication with `npm login` on the Mac. The last `npm whoami`
  returned HTTP 401; neither standard npm token environment variable is set.
  The unanswered interactive login was cancelled, without changing credentials.
- Publish the verified **0.4.0** tarball as the final release step, then verify
  registry integrity and a fresh registry installation. Registry **0.3.0** was
  latest at preparation; recheck before publishing to avoid duplicate releases.
- Do not rerun either successful mobile build or submission.
  npm 0.4.0 publication remains pending authentication.

## Authorized local iOS build

- Source: `5da570e65b65faf87e676d18f122e3fcd8094285`, identical product code
  to the successful Android release; intervening changes are release documentation.
- Initial disk availability was approximately 12 GiB. Removed generated Pods/build
  output from the active worktree and a disposable extracted 0.2.5 IPA validation
  copy, bringing availability to approximately 13 GiB. Source, running services,
  simulator data and preserved signed release artifacts remain intact. Cleanup
  receipt: `/private/tmp/lucidity-ios-026-cleanup.json`.
- Build 1192 stopped during tool preflight because an overly narrow Ruby gem
  search path hid a CocoaPods dependency. No archive/upload was produced.
  The corrected environment passes CocoaPods and Fastlane checks.
- Production **0.2.6 (1193)** built successfully locally with iCloud enabled, runtime
  `6-icloud-journal-quick-capture`, production API/authentication and existing
  frozen signing credentials. Log: `/private/tmp/lucidity-ios-026-local-build-retry.log`.

- Signed artifact checks pass: bundle ID `com.lucidity.app`, version 0.2.6 (1193),
  production API/live authentication, iCloud Notes/runtime, App Group, distribution
  signature and production iCloud entitlements. The profile permits wildcard iCloud
  services; the signed app specifically requests `CloudDocuments` / `Production`.
- IPA: **57,811,667 bytes**, SHA-256
  `1d1db973e2b72e1de1dccc9ca30a461dbe60dcf96e86eb8ead85e8fbfbc3bc22`.
  The IPA and Xcode archive/dSYMs are preserved in the release directory.
- The completed local build workspace and extracted verification copy were removed
  after preservation, restoring approximately 7 GiB free. Earlier cleanup also
  removed inactive generated Pods/codegen, an old Swift build cache and CocoaPods
  downloads after installation. Source, active dependencies and simulator data
  were preserved.
- The previous 0.2.5 (1191) EAS submission reported a late group-distribution error,
  but a direct App Store Connect check confirms `VALID` / `IN_BETA_TESTING`.
  The new submission used the existing app without recreating TestFlight groups.

- [iOS EAS submission](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/2cbdf4aa-cecd-4412-962b-5b3ea352f6e5)
  **FINISHED** at **2026-09-21 16:33:23 UTC**. A fresh App Store Connect query
  confirms **0.2.6 (1193)** is **VALID / IN_BETA_TESTING**, with uploaded date
  **2026-09-21 16:35:05 UTC**. It is available to internal TestFlight testers;
  external review/public App Store distribution was not requested.
- The delay included approximately 51 minutes installing dependencies, 43 minutes
  uploading the IPA to EAS, and 69 minutes from submission scheduling to completion.
  The upload progress display stayed at 0%, although network counters confirmed
  transfer activity. A direct Apple upload fallback was authenticated but never
  started because EAS completed successfully; there is no duplicate submission.
- Final receipts: `lucidity-ios-026-submit-live.json` and
  `lucidity-ios-026-asc-current.json`, preserved in the release directory.
- npm authentication was rechecked after the build and still returns HTTP 401.
  The verified 0.4.0 package remains unpublished pending `npm login`.
