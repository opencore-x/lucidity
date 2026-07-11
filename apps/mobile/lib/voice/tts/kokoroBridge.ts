import * as React from 'react';

/**
 * The seam between executorch's *hook-based* Kokoro TTS API and our *imperative* `TtsEngine`
 * (#293). `useTextToSpeech` must run inside the React tree, but `KokoroTts.speak()` is called
 * imperatively from `useSpeakReply`. So `<KokoroProvider>` mounts the hook and publishes an
 * imperative `KokoroHandle` here; `KokoroTts` reads it; Settings reads `status` for progress.
 *
 * This file imports NO native code (only React) — it's safe to pull in at app start. Only
 * `KokoroInner` touches `react-native-executorch`, and it's lazy-loaded, so an un-rebuilt
 * binary never crashes: the provider's ErrorBoundary flips `available` to false and speech
 * falls back to the free device voice.
 */

export interface KokoroHandle {
  /** True once the model + voice + phonemizer assets are loaded and inference is ready. */
  isReady(): boolean;
  /** 0..1 while executorch downloads the ~300 MB model on first use. */
  downloadProgress(): number;
  /** Synthesize one utterance → a 24 kHz mono PCM waveform. */
  forward(text: string, speed?: number): Promise<Float32Array>;
  /** Play a waveform; resolves when playback finishes (or is stopped). */
  play(wave: Float32Array): Promise<void>;
  /** Stop current playback immediately (barge-in). */
  stopPlayback(): void;
}

export interface KokoroStatus {
  /** Native module linked AND the provider is mounted (i.e. Kokoro is selected + rebuilt). */
  available: boolean;
  isReady: boolean;
  downloadProgress: number;
  error: string | null;
}

const INITIAL: KokoroStatus = {
  available: false,
  isReady: false,
  downloadProgress: 0,
  error: null,
};

let status: KokoroStatus = INITIAL;
let handle: KokoroHandle | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export const kokoroBridge = {
  getStatus: (): KokoroStatus => status,
  setStatus: (patch: Partial<KokoroStatus>) => {
    const next = { ...status, ...patch };
    // Skip a no-op emit so useSyncExternalStore doesn't churn.
    if (
      next.available === status.available &&
      next.isReady === status.isReady &&
      next.downloadProgress === status.downloadProgress &&
      next.error === status.error
    ) {
      return;
    }
    status = next;
    emit();
  },
  getHandle: (): KokoroHandle | null => handle,
  setHandle: (h: KokoroHandle | null) => {
    handle = h;
  },
  subscribe: (l: () => void): (() => void) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

/** Reactive Kokoro status for Settings (download progress / readiness / errors). */
export function useKokoroStatus(): KokoroStatus {
  return React.useSyncExternalStore(
    kokoroBridge.subscribe,
    kokoroBridge.getStatus,
    kokoroBridge.getStatus
  );
}
