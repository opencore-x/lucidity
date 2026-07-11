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

let speaking = false;
let token = 0;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}
function setSpeaking(v: boolean) {
  if (v !== speaking) {
    speaking = v;
    emit();
  }
}

function chunk(text: string): string[] {
  return (text.match(/[^.!?]+[.!?]*/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
}

/** Speak `raw` (markdown is stripped) via the active engine. Stops anything already speaking. */
export async function speakAloud(raw: string): Promise<void> {
  const { ttsProvider, speechRate } = useEnvStore.getState();
  const engine = resolveTtsEngine(ttsProvider);
  const myToken = ++token;
  await engine.stop(); // barge-in over any current speech (auto-reply or a previous Speak)
  const chunks = chunk(toSpeakable(raw));
  if (!chunks.length) return;
  setSpeaking(true);
  for (const c of chunks) {
    if (myToken !== token) return; // superseded or stopped
    await new Promise<void>((resolve) => {
      engine.speak(c, { rate: speechRate, onDone: resolve, onError: () => resolve() });
    });
  }
  if (myToken === token) setSpeaking(false);
}

/** Stop the current aloud playback (Stop menu item, or mic barge-in). */
export async function stopAloud(): Promise<void> {
  token++; // cancel any in-flight speakAloud loop
  setSpeaking(false);
  await resolveTtsEngine(useEnvStore.getState().ttsProvider).stop();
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
