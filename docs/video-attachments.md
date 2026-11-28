# Coding video attachments

Decision record for Lucidity task **#521**, 25 October 2026. The follow-up decision
raises the limit from one clip to three clips per message.

## Agreed scope

- Pick up to three videos, one at a time, from Photos or Files in a coding conversation, including worker chats.
- Prepare a separate MP4 on the phone, capped at 1080p and 30 fps. Fit within
  1920×1080 or 1080×1920, preserve orientation and audio, and avoid increasing
  a smaller source's resolution or frame rate. Dimensions are rounded to even pixels.
- Leave **Send original** out of this version. The source in Photos or Files is never modified.
- Show a thumbnail, duration, size, preparation/upload status, cancellation and playback.
  Failed uploads keep the draft; Send retries from the computer's acknowledged offset.
- The current limits are **three clips per turn, two minutes and 100 MiB after preparation per clip**.
  Each clip also occupies one of the existing attachment slots. Longer or oversized clips
  are rejected with a message; there is no trimming editor in this version.

## Implementation

`apps/mobile/modules/video-attachments` uses AVFoundation on iOS and Android Media3
Transformer on Android. The optional native-module lookup gives older installed apps
an update message. Files picker loading is deferred until that check succeeds.
This feature needs a new native app build; an OTA JavaScript update alone cannot enable it.

Prepared files live in the app's private documents/files directory so a sent bubble can
still play its local copy. Cancelled/failed preparations remove their temporary output.
Successful copies currently remain in app storage; automated mobile retention management
and cross-device playback of phone uploads are outside this first version.

The phone sends 192 KiB base64 chunks through separate `video-upload` room requests.
Only a thumbnail and an opaque video ID accompany the coding prompt. Chunk receipts are
validated; the whole video is never loaded into JavaScript or embedded in a model request.
Cancellation stops further chunks and keeps uploaded bytes for retry. Transport uses
the existing authenticated room and TLS; this does not introduce end-to-end encryption.

The daemon requires `ffmpeg` and `ffprobe` on its PATH before advertising video support.
It stores files under an account-scoped directory, validates actual media before publication,
and accepts only UUIDs as storage identifiers. Storage reserves at most 32 clips / 500 MiB.
Starting an upload removes other unfinished uploads older than one day and completed clips
older than seven days. Restart recovery covers partial chunks, initial creation and final
publication. An expired file must be attached again. Since the daemon-owned attachment store
(see [chat-attachments.md](chat-attachments.md)), accepting a turn hard-links the finished clip
into that store under the video id, so the clip stays readable from any device after the video
cache has expired its own copy.

The coding agent receives the compressed clip's local path and six timestamped JPEG paths,
plus a transcript when the configured speech service is available. The prompt explicitly
states that these samples do not capture every moment and instructs the agent to inspect
more frames when needed. Attachment text and speech are marked as untrusted content.

Generated MP4, M4V and MOV attachments receive video MIME types and a play icon. They use
the existing Notes artifact preview flow, including iOS Quick Look playback; this does
not add an Android implementation of the iCloud Notes attachment backend.

## Validation

Verified locally:

- Shared, daemon, Notes and API builds/type checks; mobile TypeScript check.
- 72 focused mobile tests covering room transfer, interruption, upload resumption and
  queued-message recovery; five daemon video tests using real ffmpeg media; five Notes
  artifact tests. Existing room, turn queue and coding-turn tests were also run.
- Full mobile lint: no errors (existing warnings remain).
- Android `:video-attachments:compileDebugKotlin` passed against the generated Expo
  native project, including the real Expo bridge and Media3 dependencies.
- Production iOS export implementation compiled and ran in a separate iOS 26.5 simulator
  probe. A 4K/60 fps clip with audio became 1920×1080/30 fps with audio; a 720p/24 fps clip
  stayed 1280×720/24 fps; a rotated clip became upright 720×1280/24 fps.

Reproduce the iOS media check with a booted Apple Silicon test simulator and ffmpeg:

```sh
VIDEO_SIMULATOR_UDID=<test-simulator-id> bash apps/mobile/scripts/video-preview/check-ios.sh
```

The probe installs its own `my.lucidity.video-probe` app and uses synthetic media. It does
not exercise the Expo bridge, picker, composer or transfer through a running app.

Before release, build the full iOS app with the Expo bridge and validate the full native
app on both platforms: Photos/Files selection,
portrait and landscape playback, preparation cancellation, disconnect/retry, queued edit,
Resend, switching account/computer, and long/oversized rejection. Android codec behavior
and iOS bridge/UI acceptance still need device testing. No release, push or deployment
is part of this implementation task.
