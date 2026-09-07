import * as React from 'react';
import type { KokoroStatus } from '@/lib/voice/tts/kokoroBridge';

/**
 * The copy and the derivations behind the Voice settings screen, in a module with no platform
 * twin.
 *
 * `VoiceSettingsSection.android.tsx` cannot import `./VoiceSettingsSection` — Metro resolves the
 * platform extension first, so that specifier resolves back to the twin and the module recurses
 * until the stack blows. Keeping the strings here also means the two screens explain the same
 * feature in the same words rather than drifting a sentence at a time.
 */

/** Encoder + decoder + vocab, rounded down. Only used to give the percentage a denominator. */
export const TOTAL_MB = 580;

/**
 * Whether the fetch has finished and CoreML is now compiling.
 *
 * There is no callback for this: FluidAudio reports bytes while downloading and goes silent for
 * the compile and warm-up that follow, which on a 580 MB model is a long, completely still bar —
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

export const TALK_FOOTER =
  'Dictate instead of typing: tap the mic, speak, then tap again when you’re done and it sends.';
export const RECOGNITION_FOOTER =
  'Runs entirely on-device. Apple is instant but fumbles technical terms — download a Whisper model for far better accuracy.';
export const LUCID_VOICE_FOOTER =
  'Lucid speaks replies with Kokoro, a natural on-device voice — download the ~300 MB model once and it’s free and offline forever. Also used by “Speak” when you long-press a reply. Until it’s downloaded, replies are shown as text.';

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
export const ANDROID_ENGINE_DETAIL = 'Free · built in · instant';
export const ANDROID_RECOGNITION_FOOTER =
  'Uses the speech recognition your phone already has, normally Google’s. It stays on the device when an offline language pack is installed and falls back to Google’s servers when one isn’t. iOS is on-device or nothing.';
export const ANDROID_LUCID_VOICE_FOOTER =
  'Lucid speaks replies with your phone’s own text-to-speech voice, the same one Android reads anything else aloud with. Pick a different one under Android Settings › Accessibility › Text-to-speech output. Also used by “Speak” when you long-press a reply.';
export const ANDROID_VOICE_ROW_LABEL = 'Device voice';
export const ANDROID_VOICE_ROW_DETAIL = 'Android text-to-speech · always available';

export const PREVIEW_LINE = "Hi, I'm Lucid. This is how I sound.";

// A compact set of Kokoro's American-English voices (the registry ships more).
export const KOKORO_VOICES = [
  { id: 'heart', label: 'Heart' },
  { id: 'river', label: 'River' },
  { id: 'adam', label: 'Adam' },
  { id: 'michael', label: 'Michael' },
];

export function kokoroDetail(enabled: boolean, s: KokoroStatus): string {
  if (!enabled) return 'Natural on-device voice · ~300 MB';
  if (s.error) return s.error;
  if (s.isReady) return 'On-device · ready';
  if (s.available) return `Downloading model… ${Math.round(s.downloadProgress * 100)}%`;
  return 'Preparing…';
}

export function rateTag(r: number): string {
  return r <= 0.4 ? 'slow' : r >= 0.6 ? 'fast' : 'normal';
}

export function rateValue(t: string): number {
  return t === 'slow' ? 0.4 : t === 'fast' ? 0.6 : 0.5;
}
