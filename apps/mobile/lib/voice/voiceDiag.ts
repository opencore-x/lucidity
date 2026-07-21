import type { VoiceDiagChunk } from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';
import { encodeWavBase64 } from './wav';

/**
 * Ship a completed voice-diagnostics capture to the Mac (the "Speak & Diagnose" tap). The recorder
 * lives in `speaker.ts`, which drives the synth/play loop and collects the per-stage record; this
 * module only encodes the audio and hands the bundle to the room client. Kept out of `speaker.ts`
 * so that file stays about speaking, and reached via `getSharedRoomClient()` (the same publisher
 * Settings uses) rather than threading the client through the chat UI — the menu item calls a plain
 * module function, exactly like the existing "Speak".
 */

export const KOKORO_SAMPLE_RATE = 24000; // mirrors KokoroInner's SAMPLE_RATE (24kHz PCM)

export interface VoiceDiagCapture {
  path: 'long-press' | 'auto-reply';
  voice: string;
  rate?: number;
  raw: string;
  speakable: string;
  chunks: VoiceDiagChunk[];
  /** One waveform per synthesized chunk, in order, for the concatenated WAV. */
  waves: Float32Array[];
}

export interface VoiceDiagAck {
  written: boolean;
  path?: string;
}

/**
 * Encode the captured audio to a base64 WAV and ship the bundle over the room. The daemon writes it
 * under `~/.lucidity/voice-diag` and acks with the path. A no-op (with a warning) when the room
 * client isn't up — a diagnostic is best-effort and must never throw into the speak path.
 */
export function shipVoiceDiag(
  capture: VoiceDiagCapture,
  handlers: { onAck?: (ack: VoiceDiagAck) => void; onError?: (message: string) => void } = {}
): void {
  const client = getSharedRoomClient();
  if (!client) {
    console.warn('[voiceDiag] no room client — not connected, capture not shipped');
    return;
  }
  const wavBase64 = encodeWavBase64(capture.waves, KOKORO_SAMPLE_RATE);
  client.sendVoiceDiag(
    {
      path: capture.path,
      voice: capture.voice,
      ...(capture.rate != null ? { rate: capture.rate } : {}),
      raw: capture.raw,
      speakable: capture.speakable,
      chunks: capture.chunks,
      ...(wavBase64 ? { wavBase64 } : {}),
    },
    handlers
  );
}
