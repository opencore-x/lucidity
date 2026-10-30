# Release refresh, 29 October 2026

## Current checkpoint

The existing `feat/daemon-update-acceptance` checkout was fast-forwarded to
`0babc2468fad69a8fc4db45c2f8f97ff6e34d10a`. Three local follow-up commits fix
lazy task-client loading (`3505932f`), generated route typing (`1de1e60c`), and
the scoped-memory package smoke test (`9e3cc164`). Nothing was pushed.

Mobile release branch `release/mobile-0.16.0` is at `f66eaa5f`, in
`/private/tmp/lucidity-mobile-0.16.0`. Its only additional source change is the
marketing version bump. Signing setup now passes for all four iOS targets. The
new Live Activity extension uses provisioning profile `378JKG57DX` and the
existing distribution certificate. iOS 0.16.0 (1217) is built and verified;
the user authorized its TestFlight submission, which completed successfully.
Apple reports `VALID` and `IN_BETA_TESTING` for build 1217. Android
0.16.0 (1216) is built, verified, attached, and available on Google Play's
internal testing track. EAS Free cloud
quota is exhausted (30/30, including 15/15
for each platform) until 1 November. Local builds avoid that quota.

The first iOS attempt allocated build number 1215 but produced no artifact.
The Apple login and agreement blockers are resolved: the user completed fresh
password/2FA login and accepted the updated Program License Agreement. Keep
`EXPO_NO_KEYCHAIN=1` to avoid the earlier saved-password failure. Signing setup
also requires `EXPO_NO_CAPABILITY_SYNC=1`: EAS otherwise tries to disable the
existing Sign in with Apple capability and Apple rejects that change. The
existing capabilities were preserved; no new distribution certificate was made.

## iOS: built and verified

Local EAS completed the `testflight` profile using Xcode 26.6, Node 22.17.0,
pnpm 10.28.1 and Fastlane 2.241.1. Fastlane was installed after the first local
attempt failed its prerequisite check; that attempt consumed build number 1216.
Build 1217 archived and exported successfully. Cloud quota was not used.

The signed IPA is 63,683,967 bytes, SHA256
`245a1e36517d70c728692cf7a33796deba8f74db3ae3fbe43407653aaa79cda5`.
Deep strict signature verification, all four target versions, production
push/iCloud/app-group entitlements, production API/live Clerk, beta channel,
enabled task sync, iCloud Notes, privacy declarations and native keyboard module
presence passed. The runtime is `13-icloud-live-activity`. Embedded source is
`f66eaa5`; generated EAS config reports `edited: true` despite the clean input
checkout. Certificate trust verification required running outside the sandbox.

The unchanged IPA and its verification receipt and compressed debug symbols
are retained under `~/.lucidity/releases/0.16.0-2026-10-29/`. The IPA was also
attached to this conversation through Lucidity and saved in the Notes vault.
Physical-device acceptance has not been performed.
On the user's explicit request, the unchanged IPA was uploaded to EAS Submit.
Submission `6a4c226e-a18e-452a-a9f3-7272daa1050a` targets the existing App Store
Connect app `6809219961`; EAS reports `FINISHED`, completed at
2026-10-29 17:08:40 UTC. On 30 October, `eas submit:status` verified version
0.16.0, build 1217, processing state `VALID`, internal state `IN_BETA_TESTING`,
and external state `READY_FOR_BETA_SUBMISSION`. This establishes internal beta
availability, not access by a specific tester or a public App Store release.
The [submission receipt](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/6a4c226e-a18e-452a-a9f3-7272daa1050a)
and private `testflight-status.log` record the result.
The completed 9.6 GiB EAS scratch directory and unpacked verification copy were
removed before Android; free space returned to about 9.6 GiB.

## Android: built and verified

The first local EAS process stopped after prebuild dependency installation,
before signing setup or Gradle compilation. Its generated native project was
retained at `/private/tmp/lucidity-eas-android-0.16.0/build`. The resumed build
uses its original allocated version code `1216`, the retained upload key (whose
certificate matched a previously verified release), EAS's signing/version
Gradle injection, and the normal shared-package post-install build. Native
configuration retains the beta channel and `8-android-chat-artifacts` runtime.
Gradle compiled the JavaScript bundle and reached native C++ compilation, then
the process stopped without producing an AAB. On 30 October it was resumed
from the same native outputs in an independent process, with two workers and
the existing memory limits. The resumed build completed successfully in 16m 26s;
`android-build-result.json` records exit code 0 at 2026-10-29 22:54:01 UTC
(30 October locally).

The signed AAB is 97,064,279 bytes, SHA256
`f5d892478c10e0c2cfb7ff593db78d0e982d2d63028e7e781625fc7e8142b3b9`.
Bundletool validation, signature/certificate matching, version 0.16.0/code 1216,
production API/live Clerk, enabled task sync, beta channel, local Notes, Firebase
resources, target SDK 36, and 16 KiB alignment of all 42 ARM64 libraries passed.
The runtime is `8-android-chat-artifacts`; embedded source is `f66eaa5` on
`release/mobile-0.16.0` with generated config reporting `edited: true`.

The unchanged AAB and verification receipt are retained beside the iOS release
under `~/.lucidity/releases/0.16.0-2026-10-29/`; retained hashes matched. The AAB
contains native debug metadata and was attached through Lucidity into the Notes
vault. The completed Android build scratch was removed after retention and
verification. Physical-device acceptance has not been performed.

On 30 October, the user authorized Google Play upload if it was still missing.
The pre-upload check found internal release 0.15.0 (1215), no uploaded bundle
1216, and no active Android submission. The unchanged verified AAB was submitted
with the existing `play-internal` profile and service account.
[EAS submission b2b1f7f7](https://expo.dev/accounts/ankitsejwal/projects/lucidity/submissions/b2b1f7f7-8a21-4c9a-aa84-6a41104def53)
finished at 2026-10-30 05:10:43 UTC. Independent Google verification at 05:11:44
UTC confirmed release 0.16.0/code 1216 is `completed` on `internal`, and Google's
bundle SHA256 matches the verified AAB exactly. The temporary inspection edit was
discarded. This was an internal testing release, not public production rollout;
private receipts are `android-submission-status.log` and `play-status.json`.

## API: deployed and verified

Production now runs `0babc2468fad69a8fc4db45c2f8f97ff6e34d10a`. A clean,
frozen Linux AMD64 build passed 534 API tests and 17 deployment tests. The
packaged unprivileged runtime passed authenticated and unauthenticated smoke
checks before deployment. GitHub Actions could not start because account billing
or spending limits blocked execution, so the repository deployment scripts were
run manually against the existing DigitalOcean host.

Migrations `0082_task_permanent_deletion` and `0083_coding_live_activities`
were applied. Their hashes and schema objects were verified, and existing
migration records were preserved. The PostgreSQL 17 custom-format backup is
`/opt/apps/lucidity-api/backups/pre-20261029-0babc246-pg17.dump`.
Production environment checksum is unchanged. Authenticated API routes, sync
keys, unauthenticated rejection and daemon relay presence passed after deployment;
colocated services remain healthy. The temporary SSH access rule was removed.

Live Activities remain disabled: production APNs credentials are absent. A
successful deployment does not establish native or physical-device acceptance.

## Local validation and remaining work

All eight shared/API/daemon build targets passed. Mobile unit tests passed 608;
45 of 46 SQLite tests initially passed and the remaining test passed after the
lazy-import fix. Mobile types pass; lint has no errors and 109 warnings.
Expo Doctor passed 18/21, retaining the local EAS CLI, direct config-plugins and package-version
findings; dependencies were not upgraded as part of this rebuild.
The full daemon suite had timing/bootstrap failures; all 60 tests in the affected
files passed sequentially with the real npm executable. Runtime tests passed 261,
MCP tests passed 31. Ordinary npm package verification passed CLI, native SQLite,
speech, provider binaries and both MCP entry points (49 tools).

The rebuilt ordinary daemon/MCP package is
`dist/npm/opencorelabs-lucidity-0.9.6.tgz`. It is installed at
`~/.lucidity/installations/0.9.6-9e3cc164/`, and the daemon has run from it since
14:07 UTC (verified PID 79709). The CLI/import check passed, and Claude/Codex MCP
settings now point at the retained package, preserving all other settings. A
fresh configured MCP process exposed 48 tools and passed an authenticated task
read (the isolated package verifier exposes 49 with its fixture configuration).
Existing clients may need to reconnect. The idle-gated daemon/Metro refresh
completed under `~/.lucidity/release-maintenance/refresh-20261029/`:
`receipt.json` reports `verified` and `mobile-receipt.json` reports
`metro_verified`. Live health, authenticated API, relay presence and Metro source
were rechecked at 14:41 UTC. The retained Metro source
is `~/.lucidity/releases/refresh-20261029/source` at `9e3cc164`; dependencies
were copied using APFS clones and its hosted API configuration was verified.
The helper did not launch a physical device. No npm package was published and no
managed-update enrollment was performed.

Disk cleanup removed disposable Gradle/npm/CocoaPods caches, recovering about
7.6 GiB; the later disposable-container cleanup brought free space to about
17 GiB before retaining dependencies. Existing iPad data was preserved. The API
build and test database containers created for this release have been removed.
Do not prune unrelated containers, volumes, installations or release artifacts.

Private evidence and logs are in `.context/release-2026-10-29/`. The exact API
archive is under its `api-output/` directory. The completed local EAS iOS scratch
path was `/private/tmp/lucidity-eas-ios-0.16.0`. Build logs may contain signing material and
must not be committed or attached. Retain successful signed artifacts before
removing temporary native build directories. Do not launch the physical phone
or submit additional builds to either store as part of this checkpoint alone.
