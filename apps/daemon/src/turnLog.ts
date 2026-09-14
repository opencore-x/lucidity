import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { TURNS_DIR } from './config.js';

/**
 * Durable per-turn write-ahead log (WAL) so a dropped reply can be pulled back by the
 * phone instead of being lost. Each streamed turn gets one append-only file
 * `~/.lucidity/turns/<requestId>.jsonl`; every outgoing daemon→phone stream frame is
 * appended (with a monotonic `seq`) BEFORE it goes on the socket, so a frame produced
 * while the socket is down — or while the phone is away — survives on disk. The phone
 * recovers by sending a `pull` request; the daemon replays `readState().frames` after
 * the phone's `sinceSeq`.
 *
 * The daemon OWNS `seq` here (starting at 1, per requestId). This is the linchpin of the
 * whole recovery scheme: the same `seq` must appear on the live-forwarded frame, the
 * server's replay-on-rejoin, and a daemon pull, so the phone can de-dup across all three.
 * The relay forwards frames verbatim (it no longer stamps `seq`).
 *
 * Never throws — a logging or disk error must not take a turn down; it just makes that
 * turn unrecoverable (the live frame still goes out). Mirrors `runlog.ts`.
 */

/** A logged frame: the exact wire frame plus its daemon-authored `seq`. */
export type TurnFrame = Record<string, unknown> & { seq: number };

export interface TurnState {
  /** Whether a log file exists for this turn at all (false → nothing to replay). */
  exists: boolean;
  /** Every logged frame, ascending by `seq`. */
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
    console.error(
      `[turnlog] could not append: ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
}

/**
 * One turn's log. Owns the per-requestId `seq` counter (a shared handle, NOT a closure
 * local, so a concurrent `cancel`'s terminal frame gets the next `seq` on the same
 * counter). Seeds itself from any existing file so seq keeps climbing across a daemon
 * restart (a re-created handle resumes from the file's `maxSeq`).
 */
export class TurnLog {
  private readonly path: string;
  private readonly maxBytes: number;
  private nextSeq: number;
  private bytes: number;
  private terminatedFlag: boolean;

  constructor(requestId: string, dir: string, maxBytes = MAX_TURN_LOG_BYTES) {
    this.path = join(dir, `${requestId}.jsonl`);
    this.maxBytes = maxBytes;
    const st = scanTurnFile(this.path);
    this.nextSeq = st.maxSeq + 1;
    this.bytes = st.bytes;
    this.terminatedFlag = st.terminated;
  }

  get terminated(): boolean {
    return this.terminatedFlag;
  }

  /** Stamp the next `seq`, append the frame (unless a droppable delta past the byte cap),
   *  and return the stamped frame to put on the wire. */
  write(event: Record<string, unknown>): TurnFrame {
    const seq = this.nextSeq++;
    const frame: TurnFrame = { ...event, seq };
    const type = typeof event.type === 'string' ? event.type : '';
    const droppable = type === 'delta' && this.bytes >= this.maxBytes;
    if (!droppable) {
      const line = JSON.stringify(frame) + '\n';
      if (appendLine(this.path, line))
        this.bytes += Buffer.byteLength(line, 'utf8');
    }
    if (isTerminalType(type)) this.terminatedFlag = true;
    return frame;
  }
}

/**
 * All turn logs for this daemon. Keeps an in-memory {@link TurnLog} per in-flight turn
 * (the live seq counter), dropped once the turn terminates — the file lives on for 24h.
 * The file is the source of truth for replay ({@link read}).
 */
export class TurnLogStore {
  private readonly dir: string;
  private readonly clock: () => number;
  private readonly maxBytes: number;
  private readonly logs = new Map<string, TurnLog>();

  queueDirectory(): string {
    return join(this.dir, 'queue');
  }

  constructor(
    opts: { dir?: string; now?: () => number; maxBytes?: number } = {},
  ) {
    this.dir = opts.dir ?? TURNS_DIR;
    this.clock = opts.now ?? Date.now;
    this.maxBytes = opts.maxBytes ?? MAX_TURN_LOG_BYTES;
    try {
      mkdirSync(this.dir, { recursive: true });
    } catch {
      // Best-effort; appends re-check and no-op on failure.
    }
  }

  /** Log + stamp one outgoing stream frame; returns the stamped frame to send. */
  append(requestId: string, event: Record<string, unknown>): TurnFrame {
    let log = this.logs.get(requestId);
    if (!log) {
      log = new TurnLog(requestId, this.dir, this.maxBytes);
      this.logs.set(requestId, log);
    }
    const frame = log.write(event);
    if (log.terminated) this.logs.delete(requestId); // free memory; file persists
    return frame;
  }

  /** The durable state of a turn, read from disk — for serving a `pull`. */
  read(requestId: string): TurnState {
    const { exists, frames, maxSeq, terminated } = scanTurnFile(
      join(this.dir, `${requestId}.jsonl`),
    );
    return { exists, frames, maxSeq, terminated };
  }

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
