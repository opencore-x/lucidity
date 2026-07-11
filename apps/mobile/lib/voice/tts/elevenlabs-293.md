# #293 — ElevenLabs Flash TTS behind the Pro tier (integration guide)

Status: **designed, not integrated.** The `TtsEngine` seam and `resolveTtsEngine(provider)`
hook are live (v1). This is the premium voice that slots in behind them. Deferred because it
needs three things this environment can't supply: an **API key**, an **audio player**
(`expo-audio`), and **Pro-tier gating + usage metering** (server-side). Everything below is
ready to apply.

## Cost context (why it's Pro-gated)
ElevenLabs bills per output character. Flash/Turbo v2.5 ≈ **$0.05 / 1k chars** (use this — half
the price and lower latency than Multilingual v2). Per spoken reply ≈ 1.5–6¢; ~$5–25 / user /
month at real usage. Unlike the flat Claude sub / $0 local chat, this is a **per-user variable
cost** — so it must live in Pro with a metered cap. Keep replies short (the spoken-reply nudge
#292 already does this).

## Install (at a device)
```bash
cd apps/mobile
npx expo install expo-audio   # plays the returned mp3; expo-speech can't play external audio
```
Store the ElevenLabs API key in the Keychain (reuse `lib/keychain.ts`), never in JS/config.

## The adapter (`lib/voice/tts/elevenLabsTts.ts`)
```ts
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import type { TtsEngine, TtsSpeakOptions } from '../types';
import { getElevenLabsKey } from '@/lib/keychain';

const FLASH_MODEL = 'eleven_flash_v2_5';           // cheapest + lowest latency
const DEFAULT_VOICE = 'Rachel';                    // pick a voice id in Settings

export class ElevenLabsTts implements TtsEngine {
  readonly id = 'elevenlabs';
  readonly label = 'ElevenLabs (Pro)';
  private player: AudioPlayer | null = null;

  async isAvailable(): Promise<boolean> {
    return !!(await getElevenLabsKey());
  }

  async speak(text: string, opts?: TtsSpeakOptions): Promise<void> {
    const key = await getElevenLabsKey();
    if (!key) return opts?.onError?.('No ElevenLabs key');
    // METERING: record text.length against the user's monthly cap BEFORE synth; refuse if over.
    const voiceId = opts?.voice ?? DEFAULT_VOICE;
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/stream?output_format=mp3_22050_32`,
      {
        method: 'POST',
        headers: { 'xi-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify({ text, model_id: FLASH_MODEL }),
      },
    );
    if (!res.ok) return opts?.onError?.(`ElevenLabs ${res.status}`);
    // Save bytes to a temp file and play. (Sentence-by-sentence from useSpeakReply keeps latency
    // low; the queue there already pipelines one utterance at a time.)
    const uri = `${FileSystem.cacheDirectory}tts-${Date.now()}.mp3`;
    const b64 = Buffer.from(await res.arrayBuffer()).toString('base64');
    await FileSystem.writeAsStringAsync(uri, b64, { encoding: 'base64' });
    this.player?.remove();
    this.player = createAudioPlayer({ uri });
    this.player.play();
    // Wire the player's didFinish → opts.onDone so useSpeakReply advances its queue.
  }

  async stop(): Promise<void> {
    this.player?.pause();
    this.player?.remove();
    this.player = null;
  }

  async isSpeaking(): Promise<boolean> {
    return !!this.player?.playing;
  }
}
```

## Wire it up (with the Pro gate)
```ts
// lib/voice/tts/index.ts
export function resolveTtsEngine(provider?: string | null): TtsEngine {
  if (provider === 'elevenlabs') return elevenLabs; // isAvailable() gates on the key/Pro
  return device;
}
```
Only offer the `elevenlabs` provider in Settings when the user is Pro AND a key is present;
otherwise fall back to device. `envStore.ttsProvider` already persists the choice.

## Metering (server-side — the important part)
- Count `text.length` per synthesis. Accumulate per user per month.
- Enforce a hard cap (e.g. ~500k chars ≈ ~$25) — refuse synthesis over it, fall back to the
  free device voice, and surface "voice quota reached".
- Track server-side (the phone can't be the source of truth for billing). Expose usage in
  Settings as a readout ("X of Y minutes this month").

## Settings additions
- A TTS provider row (Device / ElevenLabs — the latter shown only when Pro + key).
- An API-key field (Keychain-backed, like the existing API key section).
- A voice picker + the usage readout.

## Verify (device)
1. Enter a key, set provider = ElevenLabs, voice mode on.
2. Ask something → hear the Flash voice, sentence-chunked.
3. Barge-in still works (starting the mic calls `engine.stop()`).
4. Metering: exceed the cap → falls back to device voice with a notice.
