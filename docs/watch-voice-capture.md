# Watch voice capture

## Current continuation checkpoint — 23 September 2026

- Recovered PR #356 at `67f577aa` into the persistent Conductor workspace
  `/Users/ankitsejwal/conductor/workspaces/lucidity/seoul`, on
  `resume-watchos-pr-session`. The old temporary worktree disappeared after reboot.
- The owner installed and opened the separate **Watch Setup** diagnostic on the
  Series 4 and confirmed its green check / **Watch setup works**. The iPhone
  companion independently reports **Paired: Yes / Watch app installed: Yes**.
  CoreDevice now lists the Watch as paired/available, but direct device queries
  time out. Its Developer Mode setting is unverified.
  Do not repeat registration or installation troubleshooting without new evidence.
- The Watch is registered with the existing developer team. Signed-in Xcode
  automatic signing generated a development profile including it. Use that
  account; the existing API key cannot register devices or create bundle IDs.
- Rebuilt and restored the computer daemon from this workspace after its old
  temporary launch path disappeared. Loopback health passes; the preserved
  Parakeet v2 helper transcribes synthetic M4A successfully. Keep this workspace
  until the launch agent and CLI are moved to a durable installation.
- Built and installed **Lucidity 0.2.6 (1342)** on the iPhone, including the
  signed Watch app. Both signatures pass verification; Watch includes `arm64_32`
  and supports watchOS 10. The iPhone launched with an embedded production bundle,
  live authentication, iCloud Production and the existing App Group. The owner
  confirms the real Lucidity app is installed and launching on the Series 4. A transfer socket timeout blocked installation until the subsequent
  successful retry; no signing rejection was found.
- Native build exposed undeclared `@expo/plist` and test `xcode` dependencies.
  Added the already-locked versions in commit `8714308a`, pushed to PR #356.
  Frozen-lockfile validation, the Watch plugin test and signed Release build pass.
  API and dependency builds pass. The full daemon suite passed
  298/299 tests; its native helper timeout test passed on isolated rerun.
- **Disk blocker cleared:** owner-authorized cache cleanup recovered 15.56 GB,
  leaving 16.88 GB (15.72 GiB) free. Removed unused pnpm packages, inactive Gradle
  caches, browser/Figma caches, cached Expo downloads, and rotated Autodesk logs.
  Shared runtimes/DeviceSupport, release archives, other workspaces, installed
  dependencies, and the running Android emulator were preserved. Daemon health
  still passes. Cleanup receipt: `.context/watch-resume/disk-cleanup-20260923.json`.
- Owner approved migration 0044 and deployment of tested commit `67f577aa`.
  Migration is applied, its hash/table/constraints/indexes verified. Render
  deployment `dep-dapr0ku7bikc738gpaq0` went live at that commit on
  23 September at 11:00 UTC (superseded by the recovery below). The iPhone registered its Watch credential at
  11:00:31 UTC, and unauthenticated capture-status requests correctly return 401.
  The PR remains unmerged; later main deployments can replace this trial API.
- Real recording → transcription → action/result acceptance remains pending.
  Owner sent two recordings; at 18:58 IST no new tasks or daemon capture receipts
  exist. Production main auto-deployed `c69ea7c7` at 18:42 IST and replaced the
  trial API, causing Watch endpoints to return 404. That outage is now resolved
  by the approved recovery below. Keep saved recordings and use Retry connection.
- Merged current main to preserve its privacy fixes. Main owns migration 0044
  (comment agent provider); Watch is now 0045 with guarded creation to preserve
  credentials already installed by the earlier trial. The trial-to-merged
  migration path and repeat execution preserve an existing credential. Owner
  approved the combined recovery; pending migrations are applied and verified,
  including the missing comment-provider column. Existing credential ID/expiry
  remain unchanged. Do not replay the original Watch migration.
- Recovery deployment `dep-daptmajncjis73fmf6v0` is **live** at `c01aebe0`,
  finished 23 September 14:02:44 UTC / 19:32:44 IST. Both upload and status routes
  return expected 401 to unauthenticated probes; API health passes and daemon
  reconnects. Owner asked to retry one saved recording; actual transcription,
  task creation and Watch result are still awaiting verification.
- Recovery validation: shared/database/API builds, frozen lockfile, Watch plugin
  and 18 focused Watch/privacy/comment tests pass. Final API run passed226/227;
  the unchanged Journal0041 SQL function failed its concurrent acceptance test.
  The earlier full run passed227/227. Do not describe final full-suite as green.
  PR #356 remains draft and task #139 remains in progress. Diagnostic success
  does not complete the voice-capture feature.

Detailed local logs and recovery receipts are in `.context/watch-resume/`, with
the latest notes in `checkpoint.md`. The dated verification and restart sections
below describe the earlier state; this checkpoint supersedes their deployment
and device-setup status.

## Feature

The first Watch app records an instruction and sends the completed M4A recording
to the paired computer. Parakeet transcribes it there, then the normal Lucid
`ask` path interprets and acts on it using the user's existing tool permissions.
The Watch does not use Apple dictation or run a speech model. The computer's
existing speech model setting also applies to Watch captures.

## Watch face shortcut

The Watch app includes a WidgetKit extension, `LucidityWatchComplications`, with
circular, corner, inline and rectangular layouts. It displays a microphone and,
where space permits, Lucidity's name. Tapping opens `lucidity-watch://record`,
returning to the recorder even if the app was showing an older capture. It does
not start the microphone automatically. The static launcher needs no network,
shared credentials or periodic timeline refreshes.

The Expo plugin embeds the extension in the Watch app's `PlugIns` directory,
adds its target dependency and signing metadata, and registers the Watch URL
scheme. Both targets retain watchOS 10 / Series 4 support. The packaging test
checks nested embedding, matching versions, extension settings and repeatability.
Signed Release build 1343 passes, including both arm64_32 and arm64; phone, Watch
and extension signatures pass, and the extension profile includes the real Watch.
Real face placement and tapping the shortcut are pending owner verification.

After the updated Watch app arrives: hold the watch face, choose **Edit**, swipe
to **Complications**, select a compatible slot and choose **Lucidity**. Press the
Digital Crown to save. See [Apple's complication instructions](https://support.apple.com/en-kg/guide/watch/apd8d0b9c582/watchos).

## Flow and limits

1. Open the updated iPhone app while signed in with a connected computer. It
   provisions a separate, limited Watch credential through WatchConnectivity.
2. Open Lucidity on Watch, tap **Record**, then **Stop & Send**. Recording stops
   automatically at two minutes. AAC is mono, 16 kHz, 32 kbps; uploads are capped
   at 2 MiB. Up to 20 unfinished recordings per account are stored locally.
3. The Watch persists the audio and capture ID before a file-backed background
   HTTPS upload to `/api/watch/captures`. The API forwards it over the existing
   room without taking the paired phone's controlling connection.
4. The daemon saves the audio and receipt before acknowledging acceptance. Its
   serial capture worker transcribes, executes the instruction, then saves the
   result. Watch displays queued, transcribing, working, done, or failure status.

Initial setup needs the paired iPhone; subsequent uploads use Watch networking.
Background uploads are subject to watchOS scheduling. Open the Watch app to
retry an unavailable connection or refresh a result (foreground polling is every
five seconds). There is no push result notification or complication in this version.
The computer must be online to accept a recording; the API keeps no audio queue.

## Retry and account boundaries

A capture's UUID and issuing credential are immutable. Repeated uploads with
identical bytes return the saved receipt. A reused ID with different bytes is
rejected. Acceptance and status requests use separate, short-lived correlation
IDs; an HTTP timeout never causes the API to replay work itself.

The daemon persists `acting` before calling Lucid. An interrupted or ambiguous
action is marked **Check Lucidity** and never automatically executed again.
Transcription interrupted by shutdown can resume. This prevents duplicate action
attempts after lost replies; it cannot guarantee the outcome of external tools.
An acknowledged capture is never resubmitted by the Watch if its receipt disappears.
Do not delete daemon receipts to retry an action.

Credentials are random `luc_wc_` capabilities stored in Keychain and as hashes
on the API. They are restricted to capture submission/status, bound to the issuing
Clerk session, paired phone identity, and computer identity, and expire within
seven days. The API checks the issuing session on every request. They cannot be
used as general API or room credentials. Signing out clears the local credential
and attempts immediate revocation; session revocation also blocks further use.
Already accepted computer work may still finish.

Switching accounts hides previous captures and cancels their uploads. Old
recordings never transfer to a new credential or computer. After switching
computers, use **Computer settings → Apple Watch → Reconnect Watch capture**.
The Watch has no permission approval dialog; operations requiring interactive
approval are denied by the existing provider behavior.

Audio crosses the API over HTTPS and the daemon connection over WSS. This is not
end-to-end encryption: the API validates the upload and handles it in memory.
Audio remains on the Watch and computer until a terminal receipt; transcripts
and results remain in their local receipt history. Computer files are private
(0700 directory / 0600 files), partitioned by daemon account configuration.

## Build and rollout

`apps/mobile/plugins/withWatchCapture.js` generates a modern, single-target
watchOS 10+ SwiftUI app, embeds it in the iPhone target, and supplies EAS signing
metadata. Source lives under `apps/mobile/watch`; generated `ios` files are ignored.
The iOS runtime version changes because pairing needs the new native module.
An OTA update alone cannot install this feature.

Roll out in this order:

1. Apply pending migrations, including `0044_comment_agent_provider.sql` and
   `0045_watch_voice_capture.sql`. The latter preserves the earlier trial table.
2. Deploy the API's Watch endpoints and room bridge.
3. Build/update the daemon with Watch capture support and an installed speech
   helper (`pnpm --filter @lucidity/daemon build:speech`, then daemon build).
4. Build and install the new iOS companion and embedded Watch app. Launch the
   iPhone app once to provision the Watch credential.

## Verification on 22 September 2026

- All 755 API, daemon and mobile tests, 84 shared tests, and 13 native Swift tests pass.
- API authorization tests run against a fresh Postgres with real migrations.
- Room integration exercises acceptance, a dropped WebSocket, action completion
  while disconnected, and recovering the result without executing it twice.
- Durable queue tests cover restart, conflicting bytes, interrupted actions,
  failed transcription, corruption, and shutdown during transcription.
- Swift tests cover the Watch outbox and existing iOS capture credentials.
- Xcode successfully compiled the iPhone `QuickCapture` pod, including the new
  WatchConnectivity module. Watch sources pass SDK typechecking and compile/link into an unsigned watchOS
  device executable (minimum watchOS 10).
- The running Mac mini advertises speech availability. Its installed helper and
  cached Parakeet v2 transcribed a synthetic M4A successfully.

The user installed the watchOS 26.5 runtime on 22 September. The complete
unsigned `LucidityWatch` device target now builds successfully in Xcode,
including its asset catalog and app bundle. GitHub connectivity has recovered
and [draft PR #356](https://github.com/opencore-x/lucidity/pull/356) is open.
The Watch simulator target also builds. Simulator launch verification was stopped
when free disk space fell below 300 MiB; its temporary device data and build
intermediates were cleared, while both app bundles were retained.

GitHub Actions did not start any verification steps: the account has a payment
or Actions spending-limit issue. The failed check badges are infrastructure
failures; the local validation above passed.

Real-device recording/background upload verification remains pending. The user
confirmed **Apple Watch Series 4, watchOS 10.6.2**, paired with **Ankit’s iPhone
14 Pro**. That phone is connected by USB with Developer Mode enabled; the Watch
is not yet listed. All three devices are now on the same Xiaomi 2.4 GHz Wi-Fi,
but the Watch still does not appear in `xcdevice` or Instruments. The user reports
that Developer Mode is not listed on the Watch. The Xcode Devices and Simulators
screenshot shows only the iPhone. The user subsequently confirmed that the
Series 4 is listed in the iPhone's Watch app, so companion pairing is confirmed;
Xcode discovery remains unresolved. For Series 5 and older, Apple requires the Watch and Mac to
share a Bonjour-compatible Wi-Fi network even when the phone is connected by
cable. Developer Mode must be enabled on the Watch too. See
[Apple’s pairing instructions](https://developer.apple.com/documentation/xcode/pairing-your-devices-with-your-mac).

The new API/database, daemon capture support, and phone/Watch binaries have not
been deployed.

## Restart handoff — 22 September 2026

The owner is restarting the Mac to recover disk space. **Lucidity task #139,
Quick capture: Add new task from Watch**, contains the Codex session ID and resume
command. The task UUID is `019c6b22-2c76-7383-bc93-4df2626db68a`, in project
`019c3705-bee7-7d39-aed8-18bfd0344ae1`. Read its latest comment before resuming.

- All implementation is on `feat/watch-voice-capture`, in the isolated worktree
  `/private/tmp/lucidity-watch-voice`, pushed to draft PR #356. Another agent uses
  the main checkout; do not overwrite its work. Temporary paths may be cleaned by
  macOS, so recover the branch from GitHub into a new worktree if needed.
- The Watch is **Series 4 / watchOS 10.6.2**, paired with **Ankit's iPhone 14 Pro**
  on iOS 26.5.2. The iPhone Watch app lists it. The phone is USB-connected,
  unlocked, and has Developer Mode enabled. The Watch is worn/unlocked but its
  Developer Mode setting is absent. Mac, phone, and Watch are on Xiaomi 2.4 GHz
  Wi-Fi. Xcode 26.6 still does not discover the Watch. Do not repeat the already
  answered pairing/Wi-Fi questions or assume that installing a simulator fixes
  physical discovery.
- The watchOS 26.5 runtime is installed. Both full unsigned Watch device and
  simulator targets build; the device target supports watchOS 10. Simulator UI
  acceptance did not run: startup exhausted disk space. Only this session's
  previously unused test simulator was shut down/erased, and this session's build
  intermediates were removed. Device Support symbols, installed runtimes, release
  archives, and other agents' worktrees/dependencies were preserved. Last free
  space before restart was about 1 GiB; check again before starting a build.
- Local validation: 216 API + 299 daemon + 240 mobile + 84 shared + 13 Swift tests
  passed (852 total). API tests used fresh Postgres with real migrations. Relevant
  TypeScript checks passed; the iPhone QuickCapture pod, including the new Watch
  module, compiled. GitHub Actions jobs never started because their annotations
  report account payments/spending limits; do not describe this as a test failure.
- Retained Watch bundles, if temporary files survive, are under
  `/private/tmp/lucidity-watch-xcode-build/{Debug-watchos,Debug-watchsimulator}/LucidityWatch.app`.
  Build/test logs are `/private/tmp/lucidity-watch-*.log`. No Watch simulator is
  intentionally left running, and the temporary test Postgres was stopped.
- The live daemon previously ran from
  `/private/tmp/lucidity-habit-contribution/apps/daemon/dist/index.js` via launchd.
  Its existing Parakeet v2 helper and cached models transcribed synthetic audio
  successfully. That does not deploy this PR's capture support. Recheck the live
  launcher and coordinate with the other agent before replacing it.

After restart: read task #139 and this file, check disk/network/device discovery,
resolve Watch development pairing, then follow the rollout order above. A new
native iPhone build is required; installed TestFlight build 1193 has no Watch
capture module. Configure the real production API/Clerk build environment before
building the companion (the generated project's early prebuild used a placeholder
API URL). Preserve the existing iCloud settings. Complete actual microphone,
background upload, transcription, and action/result tests on the Series 4 before
marking this task complete. Watch full-flow acceptance also has existing task #137.
