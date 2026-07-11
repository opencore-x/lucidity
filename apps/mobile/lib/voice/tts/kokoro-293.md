# #293 — On-device Kokoro TTS (free premium voice)

**Status: spike wired, native build + runtime UNVERIFIED.** Supersedes `elevenlabs-293.md`
(ElevenLabs dropped — a metered cloud cost fought the budget-app goal; see the task decision log).

Kokoro-82M is the 2026 gold-standard open TTS (Apache-2.0, commercial-free). It runs **100%
on-device via `react-native-executorch`** (Software Mansion) for **$0 forever** after a one-time
~300 MB model download. This replaces the robotic `expo-speech` device voice with a natural one,
with no per-use cost and no server.

## What was built

| File | Role |
|---|---|
| `kokoroBridge.ts` | Executorch-free singleton bridging the hook API → our imperative `TtsEngine`. Holds the `KokoroHandle` + reactive `KokoroStatus`. Safe to import at startup. |
| `KokoroInner.tsx` | The ONLY file importing `react-native-executorch` + `react-native-audio-api`. Runs `useTextToSpeech`, plays the 24 kHz waveform, publishes the handle. Default export (for `React.lazy`). |
| `KokoroProvider.tsx` | Mounts `KokoroInner` **only when `kokoroEnabled`** (the user tapped Download), via `React.lazy` + `Suspense` + an `ErrorBoundary`. A missing native module (un-rebuilt binary) is caught → status `available:false` → replies stay silent (no lesser-voice fallback). |
| `kokoroTts.ts` | `KokoroTts implements TtsEngine`. Reads the bridge handle; speaks each sentence by `forward()` → `play()`. **Stays SILENT until the model is ready / if native isn't linked** — the robotic Apple voice was removed, so there's no fallback; a reply just isn't spoken until Kokoro is ready (`onDone` still fires so queues advance). |
| `tts/index.ts` | `resolveTtsEngine() → KokoroTts` — the only engine. |
| `VoiceSettingsSection.tsx` | New "Reply voice" section: Device vs Kokoro rows + live download %, and a Kokoro voice picker (heart/river/adam/michael). |
| `envStore.ts` | `kokoroEnabled` (opt-in download/enable gate, default false) + `kokoroVoice` (default `'heart'`), persisted. (`ttsProvider` removed — Kokoro is the only voice.) |
| `app/_layout.tsx` | Mounts `<KokoroProvider/>` (renders null unless Kokoro selected). |

## The hook ↔ engine bridge (why it's shaped this way)

executorch's TTS is a **React hook** (`useTextToSpeech(config)`), but our voice seam is an
**imperative** `TtsEngine.speak()` called from `useSpeakReply` outside the render tree. So:

```
KokoroProvider (gates on kokoroEnabled — never downloads unprompted)
  └─ React.lazy(KokoroInner)          // native import deferred to render → ErrorBoundary can catch
       └─ useTextToSpeech(config)      // owns model load + forward()/stream()
       └─ publishes KokoroHandle ──▶ kokoroBridge ◀── KokoroTts.speak() reads it
```

`forward({text, speed}) → Float32Array @ 24 kHz`, played through a `react-native-audio-api`
`AudioContext` (`createBuffer` → `AudioBufferSourceNode`, resolve on `onEnded` + a length-based
backstop). Sentences are already chunked upstream by `SentenceStreamer`, so playback starts on the
first sentence. (executorch also has a `stream()` API — a future upgrade for lower first-audio
latency; the current per-sentence `forward` is simpler and good enough.)

## API reference (react-native-executorch@0.9.2)

```ts
import { models, useTextToSpeech } from 'react-native-executorch';
const tts = useTextToSpeech(models.text_to_speech.kokoro.en_us.heart());
// tts.isReady, tts.downloadProgress (0..1), tts.error
// tts.forward({ text, speed }) → Promise<Float32Array>   (speed 1.0 = normal)
// tts.stream({ text, onNext }) → streaming chunks
```
Model registry ships en_us (heart/river/sarah/adam/michael/santa), en_gb, fr/es/it/pt/de/pl/hi.
executorch downloads model + voice + phonemizer assets from HuggingFace on first use.

## ⚠️ Native build — required before this runs

1. **Deps** (installed): `react-native-executorch@^0.9.2`, `react-native-audio-api@^0.13.1`.
2. **iOS 17 deployment target** — executorch requires it. Added to `expo-build-properties` in
   `app.config.ts` (`ios.deploymentTarget: '17.0'`). ⚠️ this drops iOS 16 devices (fine for
   dogfood). NOTE: `app.config.ts` is intentionally left **uncommitted** (it also carries the
   local `usePrecompiledModules:false` + `withFreeTeamSigning` tweaks).
3. **Rebuild**: `luc-ios` (full native rebuild). Not a JS reload — new native modules.
4. If prebuild complains about a config plugin for either lib, add per their docs (both autolink;
   none needed at time of writing).

## Verified vs not

- ✅ `tsc --noEmit` clean; API surface matched against installed d.ts.
- ✅ Guarded so an un-rebuilt binary degrades to silent replies (no startup crash) — same pattern
  as whisper.rn.
- ❌ Native compile on RN 0.85 / New Arch / SDK 56 — **unverified** (needs `luc-ios`).
- ❌ Runtime: model download, inference latency, audio playback, barge-in — unverified on device.

## Runtime test (after `luc-ios`)

1. Settings → **Reply voice → Kokoro voice → Download**. Watch "Downloading model… X%" → "On-device · ready".
2. Ask Lucid: tap mic, talk. Reply should speak in the Kokoro voice (silent until the model is ready).
3. Change **Voice** (heart/river/adam/michael) → next reply uses it.
4. Start talking mid-reply → playback stops (barge-in).

## Risks / follow-ups

- **First-audio latency**: `forward` synthesizes a whole sentence before playback. If it feels slow,
  switch to `tts.stream({ onNext })`.
- **Memory**: model is held while Kokoro is selected. Consider releasing when voice mode closes.
- **iOS 16 drop** from the deployment-target bump — acceptable pre-release; revisit before GA.
- **Apple/device TTS removed** (`expo-speech`) — the robotic voice was unusable, so Kokoro is the
  only reply voice. Trade-off: no spoken replies until the model is downloaded (dictation via the
  mic still works, and replies are always shown as text).
- **Disk cleanup on Remove**: "Remove" unmounts/disables Kokoro (frees RAM) AND deletes the
  executorch model directory (`${documentDirectory}react-native-executorch/`) to reclaim the
  ~300 MB (`deleteKokoroModel()` in `kokoroModel.ts`). Re-enabling re-downloads.
