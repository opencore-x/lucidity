# Watch voice capture

The first Watch app records an instruction and sends the completed M4A recording
to the paired computer. Parakeet transcribes it there, then the normal Lucid
`ask` path interprets and acts on it using the user's existing tool permissions.
The Watch does not use Apple dictation or run a speech model. The computer's
existing speech model setting also applies to Watch captures.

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

1. Apply database migration `0044_watch_voice_capture.sql`.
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
that Developer Mode is not listed on the Watch; Xcode’s pairing window is the next
check. For Series 5 and older, Apple requires the Watch and Mac to
share a Bonjour-compatible Wi-Fi network even when the phone is connected by
cable. Developer Mode must be enabled on the Watch too. See
[Apple’s pairing instructions](https://developer.apple.com/documentation/xcode/pairing-your-devices-with-your-mac).

The new API/database, daemon capture support, and phone/Watch binaries have not
been deployed.
