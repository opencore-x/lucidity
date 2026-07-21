import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Buffer } from 'node:buffer';
import type { VoiceDiagReportRequest } from '@lucidity/shared';
import { VOICE_DIAG_DIR } from '../config.js';

/**
 * Write a voice diagnostic capture the phone shipped (the "Speak & Diagnose" tap). Mirrors
 * `writeIncidentBundle`: a JSON bundle plus, when audio was synthesized, a sibling WAV named after
 * the same timestamp. Never throws — a diagnostics write must not take a turn (or the daemon) down;
 * on failure it returns null and the ack reports `written: false`. Filename is the ISO timestamp
 * with `:`/`.` swapped for `-`, so it's filesystem-safe and the newest sorts last lexicographically.
 *
 * The large base64 audio is split out to the `.wav` file rather than left inline in the JSON, so
 * the JSON stays readable and the audio is directly playable / transcribable.
 */
export function writeVoiceDiagBundle(
  req: VoiceDiagReportRequest,
  dir: string = VOICE_DIAG_DIR,
  now: () => number = Date.now,
): string | null {
  try {
    mkdirSync(dir, { recursive: true });
    const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-');
    const jsonPath = join(dir, `${stamp}.json`);
    const wavName = `${stamp}.wav`;
    if (req.wavBase64) {
      writeFileSync(join(dir, wavName), Buffer.from(req.wavBase64, 'base64'));
    }
    const bundle = {
      requestId: req.id,
      generatedAt: new Date(now()).toISOString(),
      path: req.path,
      voice: req.voice,
      rate: req.rate,
      device: req.device,
      raw: req.raw,
      speakable: req.speakable,
      chunks: req.chunks,
      audio: req.wavBase64 ? wavName : null,
    };
    writeFileSync(jsonPath, JSON.stringify(bundle, null, 2), 'utf8');
    return jsonPath;
  } catch {
    return null;
  }
}
