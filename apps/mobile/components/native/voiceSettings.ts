import * as React from 'react';
import type { KokoroStatus } from '@/lib/voice/tts/kokoroBridge';
import type { VoiceModel } from '@/lib/voice/types';

/**
 * The copy and the derivations behind the Voice settings screen, in a module with no platform
 * twin.
 *
 * `VoiceSettingsSection.android.tsx` cannot import `./VoiceSettingsSection` — Metro resolves the
 * platform extension first, so that specifier resolves back to the twin and the module recurses
 * until the stack blows. Keeping the strings here also means the two screens explain the same
 * feature in the same words rather than drifting a sentence at a time.
 */

/** Keep file size in download metadata, out of the recognition picker. */
export function voiceModelName(model: VoiceModel): string {
  return model.label.replace(/\s*[—–-]\s*[\d.]+\s*[MG]B\s*$/i, '').trim();
}
export function voiceModelSize(model: VoiceModel): string {
  return `${Math.round(model.sizeBytes / 1_000_000)} MB`;
}

/**
 * Whether the fetch has finished and CoreML is now compiling.
 *
 * There is no callback for this: FluidAudio reports bytes while downloading and goes silent for
 * the compile and warm-up that follow, which can leave a long, completely still bar —
 * indistinguishable from a hang, and the reason the first device test read as "stuck at 15%".
 * The Parakeet spike drew the same line by timestamping the last progress callback
 * (`SpikeViewModel.lastDownloadFinishedAt`); this is that heuristic, in React.
 *
 * A cached model fires no callbacks at all, so this correctly shows "Preparing…" for the whole
 * load rather than a bar pinned at zero.
 */
export function useCompilePhase(progress: number | undefined): boolean {
  // Records the progress value we last went quiet at, rather than a boolean. Deriving the flag by
  // comparing against the current value means state is only ever set from the timer — setting it
  // synchronously in the effect body instead would cascade renders on every progress tick.
  const [quietAt, setQuietAt] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (progress === undefined) return;
    const timer = setTimeout(() => setQuietAt(progress), 1500);
    return () => clearTimeout(timer);
  }, [progress]);
  return progress !== undefined && quietAt === progress;
}

export const TALK_FOOTER = 'Tap the microphone, speak, then tap again to send.';

/**
 * The Android half of the two sections above.
 *
 * Separate constants rather than a `Platform.select`, because these are not translations of the
 * iOS copy: they describe different engines with different privacy stories, and writing them as
 * one string with two halves is how a screen ends up claiming something that is only true on the
 * platform whoever edited it was looking at. The engine names below are the ones Android
 * settings uses, so somebody can go and find them.
 */
export const ANDROID_ENGINE_LABEL = 'Android (built in)';
export const ANDROID_ENGINE_DETAIL = 'Ready to use · no download needed';
export const ANDROID_RECOGNITION_FOOTER =
  'Uses your phone’s speech recognition. An offline language pack keeps recognition on your device; otherwise it may use the internet.';
export const ANDROID_LUCID_VOICE_FOOTER =
  'Change the voice in Android Settings → Accessibility → Text-to-speech output.';
export const ANDROID_VOICE_ROW_LABEL = 'Device voice';
export const ANDROID_VOICE_ROW_DETAIL = 'Ready to use · no download needed';

export const PREVIEW_LINE = "Hi, I'm Lucid. This is how I sound.";

// A compact set of Kokoro's American-English voices (the registry ships more).
export const KOKORO_VOICES = [
  { id: 'heart', label: 'Heart' },
  { id: 'river', label: 'River' },
  { id: 'adam', label: 'Adam' },
  { id: 'michael', label: 'Michael' },
];

export function kokoroDetail(enabled: boolean, s: KokoroStatus): string {
  if (!enabled) return 'Not downloaded';
  if (s.error) return s.available ? 'Couldn’t prepare voice' : 'Update the app to use this voice';
  if (s.isReady) return 'Ready to use';
  if (s.available && s.downloadProgress > 0 && s.downloadProgress < 1)
    return `Downloading · ${Math.round(s.downloadProgress * 100)}%`;
  return 'Preparing on this iPhone…';
}

export function rateTag(r: number): string {
  return r <= 0.4 ? 'slow' : r >= 0.6 ? 'fast' : 'normal';
}

export function rateValue(t: string): number {
  return t === 'slow' ? 0.4 : t === 'fast' ? 0.6 : 0.5;
}
