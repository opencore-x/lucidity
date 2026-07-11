# #296 — whisper.rn on-device STT engine (integration guide)

Status: **designed, not integrated.** The `SttEngine` seam and the model catalog/downloader
(#295) are live; this is the engine that consumes a downloaded model. It's deferred out of the
committed build on purpose — whisper.rn is a heavy C++ native module and needs an audio
recorder, so it can't be compile-verified without a device. Apply this at a device.

## Why file-based, not realtime
whisper.rn 0.6.0's `RealtimeTranscriber` needs a dependency-injected audio stream (extra native
wiring). Our seam already declares Whisper as **chunk-based, no partials** (`supportsPartials:
false`) — so the simpler, robust path is: record while the mic is open → on stop, transcribe the
file. That matches the "release → spinner → text" UX the composer already tolerates.

## Install (at a device)
```bash
cd apps/mobile
npx expo install whisper.rn expo-audio
```
- `whisper.rn` — the transcription engine (Metal on iOS; skip the Core ML encoder initially).
- `expo-audio` — records the utterance. Add its mic permission to `app.config.ts` (we already
  have mic permission from expo-speech-recognition, but expo-audio's plugin sets its own).

## AUDIO FORMAT — the one real gotcha
whisper.cpp wants **16 kHz mono PCM WAV**. Record at that sample rate/format so no resample step
is needed. With expo-audio, configure the recording preset to 16 kHz mono; if it only yields
m4a/AAC, add a decode/convert step (or use whisper.rn's `transcribeData` with float32 PCM).

## The adapter (`lib/voice/stt/whisperStt.ts`)
```ts
import { initWhisper, type WhisperContext } from 'whisper.rn';
import { AudioModule, RecordingPresets, useAudioRecorder } from 'expo-audio'; // or the imperative API
import type { SttEngine, SttStartOptions } from '../types';
import { modelPath } from '../modelStore';

export class WhisperStt implements SttEngine {
  readonly id: string;
  readonly label = 'Whisper (on-device)';
  readonly supportsPartials = false; // transcribes on stop
  private ctx: WhisperContext | null = null;
  private recordingUri: string | null = null;

  constructor(private modelId: string) {
    this.id = `whisper-${modelId}`;
  }

  async isAvailable(): Promise<boolean> {
    // The model file must be downloaded (#295). Lazy-init the context on first start.
    const { isInstalled } = await import('../modelStore');
    return isInstalled(this.modelId);
  }

  async requestPermissions(): Promise<boolean> {
    const res = await AudioModule.requestRecordingPermissionsAsync();
    return !!res.granted;
  }

  async start(opts: SttStartOptions): Promise<void> {
    if (!this.ctx) {
      // Metal-first: leave Core ML off until latency demands it (it needs an extra compiled
      // .mlmodelc artifact per device/OS). Load on voice-mode ENTRY; release on exit.
      this.ctx = await initWhisper({ filePath: modelPath(this.modelId), useCoreMLIos: false });
    }
    // …start recording to a 16kHz mono wav; stash this.recordingUri…
    this._opts = opts;
  }

  async stop(): Promise<void> {
    // …stop the recorder → this.recordingUri…
    if (!this.ctx || !this.recordingUri) return;
    const { promise } = this.ctx.transcribe(this.recordingUri, {
      language: 'en',
      // initial_prompt biasing — stronger than Apple's contextualStrings for our jargon:
      prompt: this._opts?.contextualStrings?.join(', '),
    });
    const { result } = await promise;
    const text = result.trim();
    if (text) this._opts?.onFinal(text);
  }

  async abort(): Promise<void> {
    // …cancel the recorder, drop this.recordingUri, no onFinal…
  }

  // Release the context when voice mode closes — a loaded model holds hundreds of MB resident.
  async dispose(): Promise<void> {
    await this.ctx?.release();
    this.ctx = null;
  }
}
```

## Wire it up
In `lib/voice/stt/index.ts`, resolve Whisper when a model is selected AND installed:
```ts
import { WhisperStt } from './whisperStt';
export function resolveSttEngine(modelId?: string | null): SttEngine {
  if (modelId) return new WhisperStt(modelId); // isAvailable() gates on the file existing
  return apple;
}
```
(Consider caching one `WhisperStt` per modelId so the context isn't re-initialised each turn,
and call `dispose()` on voice-mode exit — mirror `useVoiceInput`'s cleanup.)

## Verify (device)
1. Settings → download "Balanced — 466 MB", select it.
2. Voice mode → speak a jargon-heavy sentence → confirm accuracy beats Apple.
3. Airplane mode → still works (fully on-device).
4. Background the app mid-download → resumes.

## Native follow-ups (carried from #295)
- exclude-from-backup on the models dir (config plugin) — else iCloud backs up gigabytes.
- real sha256 of the downloaded file (native) — currently size-checked only.
