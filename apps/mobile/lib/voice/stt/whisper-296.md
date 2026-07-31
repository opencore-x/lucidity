# #296 — whisper.rn on-device STT engine (integration guide)

> **SUPERSEDED — HISTORICAL ONLY. `whisper.rn` is not in this app.** On-device STT is Parakeet
> EOU 120M via FluidAudio (#351); `whisperStt.ts`, `whisper-rn.d.ts` and the dependency are all
> deleted. Everything below describes an engine that no longer exists — including the
> press-and-hold UX, since the mic is a tap toggle and turns now end on the model's own output.
> Kept for the reasoning (why `0.6.0` was rejected, how the ggml catalog worked), not as a guide.
> The live design notes are in `modules/parakeet-stt/ios/ParakeetRecognizer.swift`.

Status *when this was written*: **back on `whisper.rn@0.5.5` + `transcribeRealtime` (#135).** The `0.6.0` upgrade dropped
`transcribeRealtime` for a `RealtimeTranscriber` whose slicer OOM'd before it ever transcribed, so
`whisperStt.ts` was rewritten onto the simple `transcribeRealtime` engine below. End-of-turn is now
**press-and-hold** (release → `stop()`), so there's no silence-timer auto-stop to be flaky — see
`components/native/HoldToTalkBar.tsx` and `hooks/useVoiceInput.ts`. Device-verify still pending
(`pnpm ios:local`): confirm 0.5.5 builds on RN 0.85 and transcription lands. This guide records the
approach + gotchas; the code below matches what's committed.

> Reference: **github.com/betomoedano/whisper-speech-recognition** (Expo + whisper.rn). Our
> `modelStore`/`catalog` (#295) already mirror its download/model-management approach almost
> exactly — this guide adopts its transcription approach too.

## Correction to the earlier plan
Whisper is **not** limited to file-based, no-partials. whisper.rn exposes
`whisperContext.transcribeRealtime()` which **captures the mic internally and streams live
interim results** — so the Whisper engine gets `supportsPartials: true`, same live-transcript
feel as Apple. No separate audio recorder, no dependency-injected audio stream.

## Version choice (important)
- **whisper.rn `0.5.5`** — has the built-in `context.transcribeRealtime()` (the example uses
  0.5.1). Marked *deprecated* in favour of `RealtimeTranscriber`, but it's the simplest path and
  its RN peer is `*`. **Pin this** and confirm it builds on our RN 0.85 / new arch on device.
- **whisper.rn `0.6.0`** (what `expo install` picks) — **removed** `context.transcribeRealtime`;
  realtime now goes through a new `RealtimeTranscriber` that needs an injected PCM audio-stream
  dependency (more wiring). Use this only if 0.5.5 won't build on RN 0.85.

## Install (at a device)
```bash
cd apps/mobile
npx expo install whisper.rn@0.5.5
```
- **No `expo-audio` needed** for capture — whisper's realtime uses its own native mic. It just
  needs the OS mic permission, which we **already** request via `expo-speech-recognition`
  (its plugin sets `NSMicrophoneUsageDescription`). Reuse that grant.
- **metro.config.js** — whisper loads `.bin` weights (and `.wav`); add them to assetExts:
  ```js
  const config = getDefaultConfig(__dirname);
  config.resolver.assetExts.push('bin', 'wav');
  module.exports = config;
  ```

## The adapter (`lib/voice/stt/whisperStt.ts`)
```ts
import { initWhisper, type WhisperContext } from 'whisper.rn';
import type { SttEngine, SttStartOptions } from '../types';
import { modelPath, isInstalled } from '../modelStore';

export class WhisperStt implements SttEngine {
  readonly id: string;
  readonly label = 'Whisper (on-device)';
  readonly supportsPartials = true; // transcribeRealtime streams interim results
  private ctx: WhisperContext | null = null;
  private stopFn: (() => Promise<void>) | null = null;
  private lastText = '';
  private opts: SttStartOptions | null = null;

  constructor(private modelId: string) {
    this.id = `whisper-${modelId}`;
  }

  async isAvailable(): Promise<boolean> {
    return isInstalled(this.modelId); // model must be downloaded (#295)
  }

  // Reuse the mic permission we already request for Apple STT — whisper's realtime capture
  // uses the same OS grant, so there's no new permission plugin to add.
  async requestPermissions(): Promise<boolean> {
    const { ExpoSpeechRecognitionModule } = await import('expo-speech-recognition');
    const res = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    return !!res.granted;
  }

  private async ensureCtx(): Promise<WhisperContext> {
    // Metal-first (skip the Core ML encoder — it's an extra per-device compiled artifact).
    if (!this.ctx) this.ctx = await initWhisper({ filePath: modelPath(this.modelId), useCoreMLIos: false });
    return this.ctx;
  }

  async start(opts: SttStartOptions): Promise<void> {
    const ctx = await this.ensureCtx();
    this.opts = opts;
    this.lastText = '';
    const { stop, subscribe } = await ctx.transcribeRealtime({
      language: opts.lang ?? 'en',
      realtimeAudioSec: 300,        // beat the 30s default; we stop on user action
      realtimeAudioSliceSec: 20,    // slice <30s so whisper's 30s window stays performant
      realtimeAudioMinSec: 2,
      // initial_prompt biasing — stronger than Apple's contextualStrings for our jargon:
      prompt: opts.contextualStrings?.join(', '),
      audioSessionOnStartIos: { category: 'PlayAndRecord', options: ['MixWithOthers'], mode: 'Default' },
      audioSessionOnStopIos: 'restore',
    });
    this.stopFn = stop;
    subscribe((e: any) => {
      const t = (e?.data?.result ?? '').trim();
      if (t) {
        this.lastText = t;
        opts.onPartial?.(t); // live interim transcript → mirrors into the composer field
      }
    });
  }

  async stop(): Promise<void> {
    await this.stopFn?.();
    this.stopFn = null;
    if (this.lastText) this.opts?.onFinal(this.lastText);
  }

  async abort(): Promise<void> {
    await this.stopFn?.();
    this.stopFn = null;
    this.lastText = '';
  }

  // Release when voice mode closes — a loaded model holds hundreds of MB resident.
  async dispose(): Promise<void> {
    await this.ctx?.release();
    this.ctx = null;
  }
}
```

## Wire it up
`lib/voice/stt/index.ts` — resolve Whisper when a model is selected AND installed. Cache one
context per model, and call `dispose()` on voice-mode exit (mirror `useVoiceInput`'s cleanup):
```ts
import { WhisperStt } from './whisperStt';
const whisperCache: Record<string, WhisperStt> = {};
export function resolveSttEngine(modelId?: string | null): SttEngine {
  if (modelId) return (whisperCache[modelId] ??= new WhisperStt(modelId));
  return apple;
}
```
Nothing else changes — `useVoiceInput` already drives any `SttEngine`, and the composer already
shows live partials (which Whisper now provides).

## Verify (device)
1. Settings → download "Balanced — 466 MB", select it.
2. Voice mode → speak a jargon-heavy sentence → live transcript populates; accuracy beats Apple.
3. Airplane mode → still works (fully on-device).
4. Confirm 0.5.5 built cleanly on RN 0.85 / new arch; if not, fall back to 0.6.0 +
   `RealtimeTranscriber` (needs a PCM audio-stream dep).

## Native follow-ups (carried from #295)
- exclude-from-backup on the models dir (config plugin) — else iCloud backs up gigabytes.
- real sha256 of the downloaded file (native) — currently size-checked only.
