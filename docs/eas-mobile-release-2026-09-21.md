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

Build, submission, merge and registry receipts will be added as they complete.
