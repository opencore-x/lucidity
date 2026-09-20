# Computer speech recognition

Computer speech recognition turns a completed recording into text. It is independent
of the chat/code models and their provider logins. The first engine is Parakeet through
[FluidAudio](https://github.com/FluidInference/FluidAudio/tree/v0.15.5), pinned to 0.15.5
with a Swift Package Manager lockfile. It runs on Apple Silicon with macOS 14 or later.

The default is `parakeet-tdt-0.6b-v2` (English). The catalog also offers
`parakeet-tdt-0.6b-v3` (25 European languages). The English batch model follows
[FluidAudio's recommendation for English recordings](https://github.com/FluidInference/FluidAudio/blob/v0.15.5/Documentation/ASR/GettingStarted.md).
Neither model uses Apple's speech recognizer. Accent quality still needs evaluation
using the owner's real recordings.

## Build and enable

From a source checkout with dependencies installed and the Swift 6 toolchain available:

```sh
pnpm --filter @lucidity/daemon build:speech
pnpm --filter @lucidity/daemon build
```

`build:speech` builds the native helper and puts it in `assets/speech` and
`dist/assets/speech`. The regular daemon build preserves that asset. On a Mac release
build, run this step before `pack:npm` so the helper is included under the published
package's `dist/assets`. Without the helper, the rest of the daemon works normally and
computer settings explains that speech recognition needs installation. Restart the
daemon after initially installing the helper so its advertised capabilities refresh.

The mobile app's **Computer settings → Speech recognition** control uses the catalog
reported by this computer. Changing it persists `sttModel` in `~/.lucidity/config.json`
and applies to the next recording without restarting. Older daemons omit the new
settings fields, so the new control stays hidden. iOS uses the existing native picker;
the shared settings screen used by Android has the same catalog and selection.

The first recording downloads the selected model into
`~/.lucidity/speech/models/<model-id>`. Subsequent requests reuse the downloaded files.
The helper keeps one model in memory for two minutes after use, then exits. Switching
models releases the previous manager. Shutdown, cancellation, and request timeout stop
the helper; an error does not take down the daemon or switch recognizers.

## Room protocol and scope

The computer advertises `transcribe` only when its selected engine can run. This uses
the existing authenticated room and device-control rules. A request has the form:

```json
{
  "id": "<uuidv7>",
  "kind": "transcribe",
  "audio": { "format": "m4a", "base64": "<complete encoded file>" }
}
```

The correlated response has `kind: "transcription"` and a `transcript` containing
`text`, `modelId`, and `durationSeconds`. Errors use the existing correlated error
frame; cancellation uses the existing `cancel` request. The mobile room client exposes
`transcribe(audio, onTranscription, onError)` and returns an ID for cancellation.

Supported containers are WAV, M4A, MP3 and CAF, limited to 10 MiB and five minutes.
The native helper checks the actual decoded duration. Compressed audio is converted by
FluidAudio/AVFoundation. Clients cannot supply computer file paths or download URLs.
Audio is written to a private temporary directory with a 0600 file and removed when
the request succeeds, fails, or is cancelled. A process crash can leave a temporary
file for normal OS temporary-directory cleanup.

Only one recording is processed at a time. A busy or offline computer reports an error;
the caller must retain the recording for an explicit retry. New requests are never
automatically replayed. The first request allows up to ten minutes for downloading and
loading; later requests reuse the warm engine. There is no live download-progress UI yet.

This change supplies transcription and model settings. The Watch capture app, its
durable audio outbox, and submitting the resulting transcript to Lucid to create a task
or perform another action remain separate work. A transcription request alone never
executes a task or command.

## Adding engines

Implement `SpeechEngine` with model metadata, availability, transcription and disposal,
then register it with `SpeechService` at daemon startup. The service owns validation,
model selection, temporary files and concurrency. Engines receive only a local file
path, a registered model ID and an abort signal. The mobile picker reads the registry;
it contains no Parakeet IDs and needs no code change for another model or engine.

## Verification

The targeted tests cover model selection/persistence, adding another engine, rejected
payloads, cancellation, cleanup, helper reuse/crash/timeout, fragmented UTF-8, room
dispatch, capability gating and mobile response handling. Shared, daemon and mobile
TypeScript checks and a native release build are part of the validation.

The local smoke test uses a generated spoken sentence, not the owner's voice, and an
isolated model cache. Device UI checks and real Watch microphone/accent evaluation are
still required before releasing the capture experience.

Verified in the isolated worktree on 20 September 2026:

- 129 targeted tests passed; shared, daemon and mobile TypeScript checks passed.
- The Swift release helper built using the checked-in dependency lockfile.
- Both v2 and v3 transcribed the 2.8-second WAV sentence “Add a task to review the mobile
  release tomorrow morning.” correctly. v2 also transcribed an AAC/M4A copy correctly.
- The v2 cold request including download/load took 83.7 seconds; a repeated warm request
  took 86 ms. The v3 first request including download/load took 92.5 seconds. These are
  single local smoke measurements, not an accent benchmark or a latency guarantee.
- The Android twin/icon audit fails with identical findings on the base commit and this
  change: 26 pre-existing SwiftUI modules without twins and two unmapped symbols.

This validation did not restart the active daemon, publish a mobile update, or modify
the shared checkout's other in-progress feature work.
