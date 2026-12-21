import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { diskFailure } from './diskSpace.js';
import { join } from 'node:path';
import { TURNS_DIR } from './config.js';
import { RuntimeStore } from './runtimeStore.js';

/**
 * SQLite owns command receipts and ordered run events. JSONL files remain bounded
 * diagnostic exports and are imported once when opening an older installation.
 * A storage failure rejects admission or propagates to the execution owner.
 */

/** A logged frame: the exact wire frame plus its daemon-authored `seq`. */
export type TurnFrame = Record<string, unknown> & { seq: number };

export interface TurnState {
  /** Whether a log file exists for this turn at all (false → nothing to replay). */
  exists: boolean;
  /** Matching frames in ascending `seq` order, possibly only a suffix. */
  frames: TurnFrame[];
  /** Highest `seq` written, or 0 when empty. */
  maxSeq: number;
  /** Whether a terminal frame (done/error/cancelled) has been logged. */
  terminated: boolean;
}

/** Frame `type`s that end a turn. Mirrors the relay's TERMINAL_TYPES — `code_result`
 *  and `clone_result` are NOT terminal (a `done` follows). */
const TERMINAL_TYPES = new Set(['done', 'error', 'cancelled']);

function isTerminalType(type: string): boolean {
  return TERMINAL_TYPES.has(type);
}

/** Soft per-turn cap. Past it, further `delta` frames stop being persisted (they still go
 *  live), but tool/code_result/terminal frames are always kept — so a runaway turn can't
 *  fill the disk yet the recoverable payloads (final answer, diff) always survive. */
export const MAX_TURN_LOG_BYTES = 12 * 1024 * 1024;

/** Default retention: prune turn logs untouched for 24h. */
export const TURN_LOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Read + parse a turn's file. Corrupt lines (a torn append from a crash) are skipped,
 *  not fatal. `bytes` is the on-disk size, used to seed the byte cap. */
function scanTurnFile(path: string): TurnState & { bytes: number } {
  if (!existsSync(path)) {
    return {
      exists: false,
      frames: [],
      maxSeq: 0,
      terminated: false,
      bytes: 0,
    };
  }
  let raw = '';
  let bytes = 0;
  try {
    raw = readFileSync(path, 'utf8');
    bytes = Buffer.byteLength(raw, 'utf8');
  } catch {
    return { exists: true, frames: [], maxSeq: 0, terminated: false, bytes: 0 };
  }
  const frames: TurnFrame[] = [];
  let maxSeq = 0;
  let terminated = false;
  for (const line of raw.split('\n')) {
    if (!line) continue;
    let obj: unknown;
    try {
      obj = JSON.parse(line);
    } catch {
      continue; // skip a torn/partial line
    }
    if (typeof obj !== 'object' || obj === null) continue;
    const frame = obj as Record<string, unknown>;
    if (typeof frame.seq !== 'number') continue;
    frames.push(frame as TurnFrame);
    if (frame.seq > maxSeq) maxSeq = frame.seq;
    if (typeof frame.type === 'string' && isTerminalType(frame.type))
      terminated = true;
  }
  frames.sort((a, b) => a.seq - b.seq);
  return { exists: true, frames, maxSeq, terminated, bytes };
}

/** Append one line; returns whether it was written (false → disk error, logged once). */
function appendLine(path: string, line: string): boolean {
  try {
    appendFileSync(path, line, 'utf8');
    return true;
  } catch (err) {
    diskFailure(err);
    console.error(
      `[turnlog] could not append: ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
}

/** Compatibility reader/exporter around the transactional local runtime ledger. */
export class TurnLogStore {
  private readonly dir: string;
  private readonly clock: () => number;
  private readonly maxBytes: number;
  private readonly exportBytes = new Map<string, number>();
  readonly runtime: RuntimeStore;

  queueDirectory(): string {
    return join(this.dir, 'queue');
  }

  constructor(
    opts: { dir?: string; now?: () => number; maxBytes?: number } = {},
  ) {
    this.dir = opts.dir ?? TURNS_DIR;
    this.clock = opts.now ?? Date.now;
    this.maxBytes = opts.maxBytes ?? MAX_TURN_LOG_BYTES;
    this.runtime = new RuntimeStore(join(this.dir, 'runtime.sqlite'));
    try {
      mkdirSync(this.dir, { recursive: true });
    } catch {
      // Best-effort; appends re-check and no-op on failure.
    }
  }

  /** Log + stamp one outgoing stream frame; returns the stamped frame to send. */
  append(requestId: string, event: Record<string, unknown>): TurnFrame {
    if (!this.runtime.status(requestId).exists) this.read(requestId);
    const before = this.runtime.status(requestId);
    const frame = this.runtime.append(requestId, event);
    if (before.terminated) return frame;
    // Bounded diagnostic exports are optional; a failed export never loses the SQLite event.
    const path = join(this.dir, `${requestId}.jsonl`);
    const bytes = this.exportBytes.get(requestId) ?? (existsSync(path) ? statSync(path).size : 0);
    if (event.type !== 'delta' || bytes < this.maxBytes) {
      const line = JSON.stringify(frame) + '\n';
      if (appendLine(path, line)) this.exportBytes.set(requestId, bytes + Buffer.byteLength(line));
    }
    if (TERMINAL_TYPES.has(String(event.type))) this.exportBytes.delete(requestId);
    return frame;
  }

  read(requestId: string, sinceSeq?: number): TurnState {
    const state = this.runtime.read(requestId, sinceSeq);
    if (state.exists) return state;
    this.runtime.importLog(requestId, scanTurnFile(join(this.dir, `${requestId}.jsonl`)));
    return this.runtime.read(requestId, sinceSeq);
  }

  /** Startup recovery is independent of whether a phone asks to replay a turn. */
  reconcile(owns: (id: string) => boolean): void {
    for (const name of readdirSync(this.dir))
      if (name.endsWith('.jsonl')) {
        const id = name.slice(0, -6);
        if (!this.runtime.status(id).exists) this.read(id);
      }
    this.runtime.reconcile(owns);
  }

  close(): void { this.runtime.close(); }

  /** Delete turn logs whose file hasn't been touched in `maxAgeMs`. Never throws. */
  prune(maxAgeMs: number = TURN_LOG_MAX_AGE_MS): void {
    const now = this.clock();
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return; // dir gone → nothing to prune
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      const p = join(this.dir, name);
      try {
        if (now - statSync(p).mtimeMs > maxAgeMs) unlinkSync(p);
      } catch {
        // A file vanished mid-sweep or is unreadable — skip it.
      }
    }
  }
}
