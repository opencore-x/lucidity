import * as React from 'react';
import type { VoiceDiagChunk } from '@lucidity/shared';
import type { TtsSpeakOptions } from '../types';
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

/** Per-chunk capture sink for the diagnostics path. Called once per chunk, in play order. */
interface CaptureSink {
  onChunk: (
    index: number,
    text: string,
    wave: Float32Array | null,
    synthOk: boolean,
    synthMs: number
  ) => void;
}

/**
 * The one speak loop, shared by `speakAloud` and `speakAndDiagnose`. SERIAL by necessity: each
 * sentence is fully synthesized, THEN played, never overlapping the two.
 *
 * We used to pipeline — synthesize the next sentence while the current one played — to hide Kokoro's
 * multi-second per-sentence synth latency. The voice diagnostics proved that's unworkable on this
 * executorch + react-native-audio-api stack: calling `forward()` while a clip is playing makes the
 * synth fail instantly (returns in <100ms with no audio) and the sentence is silently dropped. A
 * capture showed it plainly — a sentence failed exactly when the previous one had real audio
 * playing (ok, fail, ok, fail, ok). So synth and playback must not overlap. The cost is a
 * synth-length gap between sentences; shorter chunks keep it small (see `chunk`).
 *
 * When `capture` is set it reports each chunk's waveform + synth time (the diagnostics path); the
 * loop is otherwise identical, so a Speak & Diagnose runs the same code a plain Speak runs.
 */
async function speakChunks(
  chunks: string[],
  opts: TtsSpeakOptions,
  myToken: number,
  capture?: CaptureSink
): Promise<void> {
  const engine = resolveTtsEngine();
  if (!engine.synthesize) {
    // No synthesize split (device voice): drive it sequentially via speak(); nothing to capture.
    for (const c of chunks) {
      if (myToken !== token) return; // superseded or stopped
      await new Promise<void>((resolve) => {
        engine.speak(c, { ...opts, onDone: resolve, onError: () => resolve() });
      });
    }
    return;
  }
  const synth = engine.synthesize.bind(engine);
  for (let i = 0; i < chunks.length; i++) {
    if (myToken !== token) return; // superseded or stopped
    const cap = { wave: null as Float32Array | null, failed: false };
    const t0 = Date.now();
    const clip = await synth(
      chunks[i],
      capture
        ? {
            ...opts,
            onWave: (w) => {
              cap.wave = w;
            },
            onError: () => {
              cap.failed = true;
            },
          }
        : opts
    );
    const synthMs = Date.now() - t0;
    if (myToken !== token) return;
    capture?.onChunk(i, chunks[i], cap.wave, !cap.failed && cap.wave != null, synthMs);
    await clip.play();
  }
}

/** Speak `raw` (markdown is stripped) via the active engine. Stops anything already speaking. */
export async function speakAloud(raw: string): Promise<void> {
  const { speechRate } = useEnvStore.getState();
  const myToken = ++token;
  await resolveTtsEngine().stop(); // barge-in over any current speech (auto-reply or a previous Speak)
  const chunks = chunk(toSpeakable(raw));
  if (!chunks.length) return;
  setSpeaking(true);
  await speakChunks(chunks, { rate: speechRate }, myToken);
  if (myToken === token) setSpeaking(false);
}

/**
 * Speak `raw` AND capture the pipeline for diagnostics (the "Speak & Diagnose" menu item). Runs the
 * SAME loop as `speakAloud` — deliberately, so it stays a faithful mirror — and records each chunk's
 * synthesized waveform and timing. Requires an engine with `synthesize` (Kokoro); on any other voice
 * it just speaks, since there's no waveform to capture. Ships the bundle over the room at the end
 * (see voiceDiag) — best-effort, never throws into speech.
 */
export async function speakAndDiagnose(raw: string): Promise<void> {
  const engine = resolveTtsEngine();
  if (!engine.synthesize) {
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

  const perChunk: VoiceDiagChunk[] = [];
  const waves: Float32Array[] = [];
  await speakChunks(chunks, { rate: speechRate }, myToken, {
    onChunk: (index, text, wave, synthOk, synthMs) => {
      if (wave) waves.push(wave);
      perChunk.push({
        index,
        text,
        synthOk,
        synthMs,
        ...(wave ? { durationMs: Math.round((wave.length / KOKORO_SAMPLE_RATE) * 1000) } : {}),
      });
    },
  });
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
