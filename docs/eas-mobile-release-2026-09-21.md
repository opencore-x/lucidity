# Mobile and computer release — 21 September 2026

The owner requested merging the habit/Automations changes, EAS cloud builds for
Android and TestFlight, a local daemon rebuild, and the npm publication last.
Mobile builds must stay in the cloud because local disk space is limited.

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
  subscription purchase is authorized. Do not substitute a local iOS build.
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
- The existing phone Metro/API processes remain available. No local native
  mobile build was performed. The disposable test database was stopped/removed;
  approximately 3 GiB disk space remains free.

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
- TestFlight remains pending EAS iOS quota/plan change; no iOS build/submission
  was created for 0.2.6. Do not substitute a local native build or claim tester
  availability from a queued submission.


## Preserved release artifacts and remaining actions

Artifacts and logs are saved in
`~/.lucidity/releases/0.2.6-eas-2026-09-21/`, including the AAB, verified npm
archive, pack report, checksums, cloud receipts and installation logs.

- Enable EAS iOS cloud capacity before requesting another iOS build. Use the
  merged product source, `production` profile and existing TestFlight destination.
  The most recent usage check still reports Free / iOS 15 of 15 builds.
- Renew npm authentication with `npm login` on the Mac. The last `npm whoami`
  returned HTTP 401; neither standard npm token environment variable is set.
  The unanswered interactive login was cancelled, without changing credentials.
- Publish the verified **0.4.0** tarball as the final release step, then verify
  registry integrity and a fresh registry installation. Registry **0.3.0** was
  latest at preparation; recheck before publishing to avoid duplicate releases.
- Do not rerun the successful Android build/submission. No iOS 0.2.6 build or
  npm 0.4.0 publication has been completed by this session.
