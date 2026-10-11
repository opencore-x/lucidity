import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  IncidentTurn,
  IncidentSnapshot,
  IncidentDiagEvent,
} from '@lucidity/shared';
import type { TurnState } from '../turnLog.js';
import { INCIDENTS_DIR } from '../config.js';
import type { RoomTelemetryEvent } from './telemetry.js';
import {
  detectInvariants,
  SESSION_STATE_INVARIANTS,
  type InvariantFinding,
} from './detectors.js';

/**
 * The incident merge (#314, step 2): join the phone's per-message ledger to the daemon's turn
 * log by `requestId` and write a correlated bundle Claude Code can read. The join is what tells
 * the three failure classes apart — a distinction neither end can make alone (see CLAUDE.md
 * "Connection Diagnostics & Incidents"). Correlation is by `requestId`/`seq` only, never
 * wall-clock: the phone and Mac clocks skew, but the daemon-authored `seq` is the one spine both
 * sides share.
 *
 *   - outbound-loss  — the phone marked the turn sent/stale-send but the daemon's turn log has no
 *                      record of that id: the prompt never reached the Mac (frozen socket / unflushed outbox).
 *   - inbound-loss   — the daemon produced frames (up to its `maxSeq`) but the phone settled short of
 *                      them: the reply exists on disk and is recoverable via a `pull`.
 *   - session-reset  — delivered and answered, but from a fresh memoryless session (`freshStart`):
 *                      the turn succeeded yet lost its thread memory.
 */

export type IncidentClass =
  | 'ok' // delivered a completed answer
  | 'execution-error' // delivery succeeded; execution failed
  | 'history-unavailable' // no retained receipt; acceptance cannot be established
  | 'cancelled' // the user stopped it — not a failure
  | 'pending' // still plausibly in flight — too early to call a loss
  | 'outbound-loss'
  | 'inbound-loss'
  | 'session-reset';

/** The daemon's turn-log view of one turn, reduced to what the join needs. */
export interface DaemonTurnView {
  exists: boolean;
  terminated: boolean;
  maxSeq: number;
  frameCount: number;
  /** The KIND of terminal the Mac logged, which `terminated` alone hides. A `done` is a real
   *  reply on disk (pullable); an `error` means the turn died mid-flight (a daemon restart or
   *  crash) — there's nothing to recover, so re-send. This distinction is the difference between
   *  "your answer is waiting" and "that turn is gone", and the classifier now reads it. */
  terminalType: 'done' | 'error' | 'cancelled' | null;
  /** A preview of the terminal frame's text/message — e.g. the error reason ("Lucid restarted…"). */
  terminalDetail?: string;
}

/** One daemon frame, trimmed for the bundle so a huge code turn can't bloat it. */
export interface FrameBrief {
  seq: number;
  type: string;
  preview?: string;
}

/** The offending turn seen frame-by-frame from the Mac's side (#178) — the tail of what the
 *  daemon logged, and exactly which frames the phone never received. This is what lets a reader
 *  compare "what the Mac had" against "what the phone got" without guessing. */
export interface IncidentFocus {
  requestId: string;
  phoneSeq: number;
  daemonMaxSeq: number;
  terminalType: 'done' | 'error' | 'cancelled' | null;
  /** The last frames the daemon logged for this turn (seq-ordered). */
  frames: FrameBrief[];
  /** The frames the phone is missing — daemon frames past the phone's seq high-water. */
  missed: FrameBrief[];
}

const FRAME_TERMINALS = new Set(['done', 'error', 'cancelled']);
const FOCUS_FRAME_TAIL = 30; // last N daemon frames to ship for the focus turn
const FOCUS_MISSED_MAX = 25; // cap the missed list so a badly-behind turn can't bloat the bundle
const PREVIEW_LEN = 120;

function framePreview(f: Record<string, unknown>): string | undefined {
  const raw = f.text ?? f.message ?? f.summary ?? f.diff ?? f.name;
  if (typeof raw !== 'string' || !raw) return undefined;
  return raw.slice(0, PREVIEW_LEN).replace(/\s+/g, ' ').trim();
}

function briefFrame(f: Record<string, unknown>): FrameBrief {
  const preview = framePreview(f);
  return {
    seq: typeof f.seq === 'number' ? f.seq : 0,
    type: typeof f.type === 'string' ? f.type : '?',
    ...(preview ? { preview } : {}),
  };
}

/** The kind of the LAST terminal frame (done/error/cancelled), or null if the turn never ended. */
function terminalTypeOf(
  frames: readonly Record<string, unknown>[],
): DaemonTurnView['terminalType'] {
  for (let i = frames.length - 1; i >= 0; i--) {
    const t = frames[i]!.type;
    if (typeof t === 'string' && FRAME_TERMINALS.has(t))
      return t as DaemonTurnView['terminalType'];
  }
  return null;
}

/** One turn after the join: the phone's record ⋈ the daemon's turn log, with a verdict. */
export interface JoinedTurn {
  requestId: string;
  kind: string;
  class: IncidentClass;
  recoverable: boolean;
  phone: IncidentTurn;
  daemon: DaemonTurnView;
}

export interface IncidentVerdict {
  class: IncidentClass;
  requestId: string | null;
  phoneState?: string;
  phoneSeq?: number;
  daemonMaxSeq?: number;
  daemonTerminated?: boolean;
  /** What the Mac's terminal actually was — `done` (reply waiting) vs `error` (turn died). */
  terminalType?: DaemonTurnView['terminalType'];
  recoverable: boolean;
  note: string;
}

export interface IncidentBundle {
  /** The one-line class + offending requestId (+ any tripped invariants) — read first. */
  summary: string;
  class: IncidentClass;
  requestId: string | null;
  generatedAt: string;
  machine: string;
  reason?: string;
  verdict: IncidentVerdict;
  /** Named invariants the detectors tripped (#314 step 3) — the specific "why" behind the class. */
  findings: InvariantFinding[];
  turns: JoinedTurn[];
  /** The offending turn frame-by-frame from the Mac's side (#178) — the daemon's own frames and
   *  the exact ones the phone missed. Present when the offender has a turn log. */
  focus?: IncidentFocus;
  /** The daemon's connection timeline (its telemetry ring). */
  timeline: RoomTelemetryEvent[];
  /** The phone socket's internals at incident time, when the frame carried them. */
  snapshot?: IncidentSnapshot;
  /** The tail of the phone's diag ring, when the frame carried it. */
  phoneDiag?: IncidentDiagEvent[];
  /** The phone's stutter-meter reading, when the frame carried one. */
  perf?: Record<string, unknown>;
}

/** Severity for picking which turn a bundle headlines. Higher = worse. */
const SEVERITY: Record<IncidentClass, number> = {
  'execution-error': 4,
  'outbound-loss': 4,
  'history-unavailable': 1,
  'session-reset': 3,
  'inbound-loss': 2,
  pending: 1,
  cancelled: 0,
  ok: 0,
};

/**
 * Classify one turn from the phone record joined to the daemon's turn-log view. Pure — the
 * whole point is that it's decidable from the two records' `requestId`/`seq`/terminal flags,
 * with no clock comparison.
 */
export function classifyTurn(
  phone: IncidentTurn,
  daemon: DaemonTurnView,
): IncidentClass {
  // Answered from a fresh, memoryless session — delivered, but the thread memory is gone.
  if (phone.sessionReset) return 'session-reset';
  // The phone got a terminal: a real reply, or a daemon error that reached it. Either way the
  // connection worked — an error the phone displayed is not a connection loss.
  if (phone.state === 'error') return 'execution-error';
  if (phone.state === 'done') return 'ok';
  if (phone.state === 'cancelled') return 'cancelled';

  const phoneSeq = phone.seq ?? 0;
  if (daemon.exists) {
    // A turn log for this id means the prompt reached the Mac and the daemon began producing —
    // so it is never outbound-loss. Did the phone get everything the Mac wrote?
    if (daemon.terminated) return 'inbound-loss'; // Mac finished; phone never settled done
    if (daemon.maxSeq > phoneSeq) return 'inbound-loss'; // Mac wrote frames the phone never saw
    return 'pending'; // Mac still working, phone has caught up — no loss yet
  }

  // Missing legacy logs may have expired. Even a settled phone request is not proof
  // that the daemon never accepted it.
  const settled =
    phone.state === 'timeout' ||
    phone.state === 'lost' ||
    phone.endedAt != null;
  if (phone.staleSend || phone.transport === 'outbox' || settled)
    return 'history-unavailable';
  return 'pending';
}

/** A turn is truly recoverable only when the Mac finished it with a real reply (`done`). An
 *  `error` terminal is a turn that died mid-flight — a pull just re-serves the error, so it's
 *  "resend", not "recover". A non-terminated turn's tail may still be pullable. */
function isRecoverable(cls: IncidentClass, daemon: DaemonTurnView): boolean {
  if (cls !== 'inbound-loss') return false;
  return daemon.terminalType === 'done' || daemon.terminalType === null;
}

function noteFor(t: JoinedTurn): string {
  const { phone, daemon, requestId } = t;
  const id = requestId.slice(0, 8);
  const missed = Math.max(0, daemon.maxSeq - (phone.seq ?? 0));
  switch (t.class) {
    case 'execution-error':
      return `Turn ${id} delivered an execution error${daemon.terminalDetail ? `: ${daemon.terminalDetail}` : '.'} Inspect that failure before retrying; delivery and execution are separate outcomes.`;
    case 'history-unavailable':
      return `No retained receipt for turn ${id}. Its earlier history may have expired or it may never have been accepted. The outcome is unknown; do not rerun it automatically.`;
    case 'outbound-loss':
      return `Turn ${id} (${phone.kind}) left the phone ${
        phone.staleSend ? 'on a socket that only looked open' : 'via the outbox'
      } but the daemon's turn log has no record of it — the prompt never reached the Mac.`;
    case 'inbound-loss':
      // Terminal TYPE decides whether this is a waiting reply or a dead turn — the crux the old
      // "recoverable via a pull" note got wrong (it called a restart-killed turn recoverable).
      if (daemon.terminalType === 'error')
        return `The Mac terminated turn ${id} with an error${
          daemon.terminalDetail ? ` ("${daemon.terminalDetail}")` : ''
        } at seq ${daemon.maxSeq}; the phone settled '${phone.state}' at seq ${
          phone.seq ?? 0
        }. The recorded error is available by pull. Inspect workspace and provider state before choosing to retry.`;
      if (daemon.terminalType === 'done')
        return `The Mac ran turn ${id} to completion (done at seq ${daemon.maxSeq}) but the phone settled '${phone.state}' at seq ${
          phone.seq ?? 0
        } — it is missing ${missed} frame${missed === 1 ? '' : 's'} incl. the reply, which is on disk and recoverable via a pull.`;
      return `The Mac produced ${daemon.maxSeq} frames for turn ${id} (not yet terminated) but the phone settled '${phone.state}' at seq ${
        phone.seq ?? 0
      } — it is ${missed} frame${missed === 1 ? '' : 's'} behind; a pull replays the gap.`;
    case 'session-reset':
      return `Turn ${id} (${phone.kind}) was delivered and answered, but from a fresh memoryless session (freshStart) — it succeeded yet lost its thread memory.`;
    case 'pending':
      return `Turn ${id} (${phone.kind}) is still in flight — the daemon ${
        daemon.exists ? 'is producing frames' : 'has no log yet'
      } and the phone hasn't settled it.`;
    case 'cancelled':
      return `Turn ${id} (${phone.kind}) was stopped by the user.`;
    default:
      return `Turn ${id} (${phone.kind}) delivered cleanly.`;
  }
}

/** Pick the turn a bundle headlines: the flagged one if it's non-trivial, else the worst. */
function pickOffender(
  turns: JoinedTurn[],
  focusRequestId?: string,
): JoinedTurn | null {
  if (focusRequestId) {
    const f = turns.find((t) => t.requestId === focusRequestId);
    if (f) return f;
  }
  const candidates = turns.filter((t) => SEVERITY[t.class] >= 1);
  if (!candidates.length) return null;
  return candidates.sort(
    (a, b) =>
      SEVERITY[b.class] - SEVERITY[a.class] ||
      b.phone.startedAt - a.phone.startedAt,
  )[0]!;
}

export interface BuildIncidentOptions {
  ledger: IncidentTurn[];
  /** The daemon's turn logs — only `read` is used, so a test can pass a stub. */
  turnLogs: { read(requestId: string): TurnState };
  timeline: RoomTelemetryEvent[];
  machine: string;
  focusRequestId?: string;
  reason?: string;
  /** The phone socket snapshot + diag ring, when the frame carried them — feeds the detectors. */
  snapshot?: IncidentSnapshot;
  diag?: IncidentDiagEvent[];
  perf?: Record<string, unknown>;
  now?: () => number;
}

/** Join the phone ledger to the turn log and produce the bundle object (does not write it). */
export function buildIncidentBundle(
  opts: BuildIncidentOptions,
): IncidentBundle {
  const now = opts.now ?? Date.now;
  const turns: JoinedTurn[] = opts.ledger.map((phone) => {
    const st = opts.turnLogs.read(phone.requestId);
    const terminalFrame = [...st.frames]
      .reverse()
      .find(
        (f) =>
          typeof f.type === 'string' && FRAME_TERMINALS.has(f.type as string),
      );
    const daemon: DaemonTurnView = {
      exists: st.exists,
      terminated: st.terminated,
      maxSeq: st.maxSeq,
      frameCount: st.frames.length,
      terminalType: terminalTypeOf(st.frames),
      ...(terminalFrame && framePreview(terminalFrame)
        ? { terminalDetail: framePreview(terminalFrame) }
        : {}),
    };
    const cls = classifyTurn(phone, daemon);
    return {
      requestId: phone.requestId,
      kind: phone.kind,
      class: cls,
      recoverable: isRecoverable(cls, daemon),
      phone,
      daemon,
    };
  });

  const offender = pickOffender(turns, opts.focusRequestId);
  // Frame-by-frame view of the offender from the Mac's side (#178): what the daemon logged, and
  // exactly which frames the phone never got. Re-reads just the one turn's log (cheap, on-demand).
  let focus: IncidentFocus | undefined;
  if (offender && offender.daemon.exists) {
    const frames = opts.turnLogs.read(offender.requestId).frames;
    const phoneSeq = offender.phone.seq ?? 0;
    focus = {
      requestId: offender.requestId,
      phoneSeq,
      daemonMaxSeq: offender.daemon.maxSeq,
      terminalType: offender.daemon.terminalType,
      frames: frames.slice(-FOCUS_FRAME_TAIL).map(briefFrame),
      missed: frames
        .filter((f) => typeof f.seq === 'number' && f.seq > phoneSeq)
        .slice(0, FOCUS_MISSED_MAX)
        .map(briefFrame),
    };
  }
  const cls = offender?.class ?? 'ok';
  const verdict: IncidentVerdict = offender
    ? {
        class: offender.class,
        requestId: offender.requestId,
        phoneState: offender.phone.state,
        phoneSeq: offender.phone.seq,
        daemonMaxSeq: offender.daemon.maxSeq,
        daemonTerminated: offender.daemon.terminated,
        terminalType: offender.daemon.terminalType,
        recoverable: offender.recoverable,
        note: noteFor(offender),
      }
    : {
        class: 'ok',
        requestId: null,
        recoverable: false,
        note: `All ${turns.length} recorded turns delivered cleanly.`,
      };

  // Run the invariant detectors over the full evidence (#314 step 3). Session-wide findings
  // apply to every turn; the offender's own turn-scoped findings name why IT failed.
  // Which turns the Mac actually finished with a real reply — RECOVERY_STALL needs this to tell a
  // stalled recovery (reply on disk, pull failed) from a turn that genuinely died.
  const daemonDone = new Set(
    turns.filter((t) => t.daemon.terminalType === 'done').map((t) => t.requestId),
  );
  const findings = detectInvariants({
    turns: opts.ledger,
    snapshot: opts.snapshot,
    diag: opts.diag ?? [],
    now: now(),
    daemonDone,
  });
  // The offender's one-line summary is tagged with its OWN turn-scoped findings plus session
  // conditions that describe the connection state (WRONG_ROOM/STALE_LIVE_SOCKET/HALF_OPEN) — those
  // plausibly explain its loss. A historical session event (a past SUSPEND_GAP that may not have
  // overlapped this turn) is deliberately left out of the tag; it still rides in `findings`. With
  // no offender, everything that tripped is named — there's no specific turn to mislead.
  const relevant = offender
    ? findings.filter(
        (f) =>
          (f.scope === 'turn' && f.requestId === offender.requestId) ||
          (f.scope === 'session' && SESSION_STATE_INVARIANTS.has(f.invariant)),
      )
    : findings;
  const tag = relevant.length
    ? ` [${relevant.map((f) => f.invariant).join(', ')}]`
    : '';

  const summary = offender
    ? `${offender.class}: ${offender.requestId} — ${noteFor(offender)}${tag}`
    : findings.length
      ? `no delivery failure, but invariants tripped${tag}`
      : `no incident — all ${turns.length} recorded turns delivered cleanly`;

  return {
    summary,
    class: cls,
    requestId: offender?.requestId ?? null,
    generatedAt: new Date(now()).toISOString(),
    machine: opts.machine,
    ...(opts.reason ? { reason: opts.reason } : {}),
    verdict,
    findings,
    turns,
    ...(focus ? { focus } : {}),
    timeline: opts.timeline,
    ...(opts.snapshot ? { snapshot: opts.snapshot } : {}),
    ...(opts.diag ? { phoneDiag: opts.diag } : {}),
    ...(opts.perf ? { perf: opts.perf } : {}),
  };
}

/**
 * Write a bundle to `<dir>/<ISO-ts>.json`. Never throws — a diagnostics write must not take a
 * turn (or the daemon) down; on failure it returns null and the ack reports `written: false`.
 * The `:` in an ISO timestamp is replaced so the name is filesystem-safe while staying sortable
 * (the consumer reads the newest file lexicographically).
 */
export function writeIncidentBundle(
  bundle: IncidentBundle,
  dir: string = INCIDENTS_DIR,
  now: () => number = Date.now,
): string | null {
  try {
    mkdirSync(dir, { recursive: true });
    const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-');
    const path = join(dir, `${stamp}.json`);
    writeFileSync(path, JSON.stringify(bundle, null, 2), 'utf8');
    return path;
  } catch {
    return null;
  }
}
