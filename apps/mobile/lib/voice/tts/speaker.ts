import * as React from 'react';
import type { VoiceDiagChunk } from '@lucidity/shared';
import { resolveTtsEngine } from './index';
import { toSpeakable } from '../speakable';
import { shipVoiceDiag, KOKORO_SAMPLE_RATE } from '../voiceDiag';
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
// its speaking flag entirely to itself, so `useAloudSpeaking()` — and therefore the speaker fab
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

/**
 * Speak `raw` AND capture the pipeline for diagnostics (the "Speak & Diagnose" menu item). Runs a
 * deliberately SERIAL synth → record → play loop rather than `speakAloud`'s pipelined one, so each
 * chunk's synth timing and waveform are captured cleanly — the synthesized audio is identical
 * either way, and a diagnostic tap can afford the small inter-sentence gap. Requires an engine with
 * `synthesize` (Kokoro); on any other voice it just speaks, since there's no waveform to capture.
 * Ships the bundle over the room at the end (see voiceDiag) — best-effort, never throws into speech.
 */
export async function speakAndDiagnose(raw: string): Promise<void> {
  const engine = resolveTtsEngine();
  const synth = engine.synthesize?.bind(engine);
  if (!synth) {
    await speakAloud(raw); // device voice: nothing to capture, just speak
    return;
  }
  const { speechRate, kokoroVoice } = useEnvStore.getState();
  const myToken = ++token;
  await engine.stop(); // barge-in over any current speech
  const speakable = toSpeakable(raw);
  const chunks = chunk(speakable);
  if (!chunks.length) return;
  setSpeaking(true);
  const opts = { rate: speechRate };

  const perChunk: VoiceDiagChunk[] = [];
  const waves: Float32Array[] = [];
  for (let i = 0; i < chunks.length; i++) {
    if (myToken !== token) break; // superseded or stopped — stop capturing and playing
    // A holder rather than a bare `let`: the callback assigns from a closure, and a property read
    // narrows correctly afterwards where a closure-assigned local would be widened to `never`.
    const cap: { wave: Float32Array | null; failed: boolean } = { wave: null, failed: false };
    const t0 = Date.now();
    const clip = await synth(chunks[i], {
      ...opts,
      onWave: (w) => {
        cap.wave = w;
      },
      onError: () => {
        cap.failed = true;
      },
    });
    const synthMs = Date.now() - t0;
    if (cap.wave) waves.push(cap.wave);
    perChunk.push({
      index: i,
      text: chunks[i],
      synthOk: !cap.failed && cap.wave != null,
      synthMs,
      ...(cap.wave
        ? { durationMs: Math.round((cap.wave.length / KOKORO_SAMPLE_RATE) * 1000) }
        : {}),
    });
    if (myToken !== token) break;
    await clip.play();
  }
  if (myToken === token) setSpeaking(false);

  // Ship even if a later Speak superseded playback — the pipeline record is what we came for.
  shipVoiceDiag({
    path: 'long-press',
    voice: kokoroVoice,
    rate: speechRate,
    raw,
    speakable,
    chunks: perChunk,
    waves,
  });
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
