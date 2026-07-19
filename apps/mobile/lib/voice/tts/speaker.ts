import * as React from 'react';
import { resolveTtsEngine } from './index';
import { toSpeakable } from '../speakable';
import { useEnvStore } from '@/stores/envStore';

/**
 * Imperative "speak this reply aloud" control for the chat context-menu (long-press → Speak).
 * Separate from `useSpeakReply` (which auto-speaks voice-initiated turns) but shares the same
 * resolved TTS engine singleton, so the free device voice or on-device Kokoro is used per the
 * user's Settings choice. Sentence-chunked so playback starts on the first sentence, and
 * cancellable via a monotonic token so a new Speak (or Stop / mic barge-in) supersedes the old.
 */

// Two independent things can be speaking: this module's `speakAloud` (long-press → Speak) and
// `useSpeakReply` (auto-speaks a voice-initiated reply). They're tracked separately and OR'd,
// because the UI question is only ever "is anything speaking". Before this, `useSpeakReply` kept
// its speaking flag entirely to itself, so `useAloudSpeaking()` — and therefore the StopSpeakingFab
// — stayed false through exactly the auto-spoken replies the fab exists to interrupt.
let aloudActive = false;
let replyActive = false;
let replyStop: (() => void) | null = null;
let speaking = false;
let token = 0;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}
function sync() {
  const v = aloudActive || replyActive;
  if (v !== speaking) {
    speaking = v;
    emit();
  }
}
function setSpeaking(v: boolean) {
  aloudActive = v;
  sync();
}

/**
 * Publish `useSpeakReply`'s playback into the shared flag, and hand over a stopper so `stopAloud()`
 * can cancel it. Without the stopper, Stop would silence the engine but leave that hook's queue
 * pumping the next sentence straight back out.
 */
export function setReplySpeaking(active: boolean, stop?: () => void): void {
  replyActive = active;
  replyStop = active ? (stop ?? null) : null;
  sync();
}

function chunk(text: string): string[] {
  return (text.match(/[^.!?]+[.!?]*/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
}

/** Speak `raw` (markdown is stripped) via the active engine. Stops anything already speaking. */
export async function speakAloud(raw: string): Promise<void> {
  const { speechRate } = useEnvStore.getState();
  const engine = resolveTtsEngine();
  const myToken = ++token;
  await engine.stop(); // barge-in over any current speech (auto-reply or a previous Speak)
  const chunks = chunk(toSpeakable(raw));
  if (!chunks.length) return;
  setSpeaking(true);
  const opts = { rate: speechRate };

  if (engine.synthesize) {
    // Pipelined: synthesize the NEXT sentence while the current one is still playing, so a
    // synthesis-heavy voice (on-device Kokoro) doesn't leave a multi-second gap between sentences.
    // Only the first sentence pays the synth latency up front. `synthesize` never rejects, so the
    // prefetched clip we may abandon on a supersede/stop can't become an unhandled rejection.
    let next = engine.synthesize(chunks[0], opts);
    for (let i = 0; i < chunks.length; i++) {
      const clip = await next;
      if (myToken !== token) return; // superseded or stopped
      if (i + 1 < chunks.length) next = engine.synthesize(chunks[i + 1], opts); // prefetch
      await clip.play();
      if (myToken !== token) return;
    }
  } else {
    for (const c of chunks) {
      if (myToken !== token) return; // superseded or stopped
      await new Promise<void>((resolve) => {
        engine.speak(c, { ...opts, onDone: resolve, onError: () => resolve() });
      });
    }
  }
  if (myToken === token) setSpeaking(false);
}

/** Stop whatever is speaking — a Speak from the menu, or an auto-spoken reply (Stop fab, mic
 *  barge-in). Both paths, so one Stop always means silence. */
export async function stopAloud(): Promise<void> {
  token++; // cancel any in-flight speakAloud loop
  replyStop?.(); // drop useSpeakReply's queue too, or it just pumps the next sentence
  replyActive = false;
  replyStop = null;
  setSpeaking(false);
  await resolveTtsEngine().stop();
}

/** Reactive "is a Speak in progress" flag so the context menu can toggle Speak ↔ Stop. */
export function useAloudSpeaking(): boolean {
  return React.useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => speaking,
    () => speaking
  );
}
