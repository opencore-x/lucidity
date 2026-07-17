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
import { detectInvariants, type InvariantFinding } from './detectors.js';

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
  | 'ok' // delivered cleanly (a normal reply, or a delivered daemon error)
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
  /** The daemon's connection timeline (its telemetry ring). */
  timeline: RoomTelemetryEvent[];
  /** The phone socket's internals at incident time, when the frame carried them. */
  snapshot?: IncidentSnapshot;
  /** The tail of the phone's diag ring, when the frame carried it. */
  phoneDiag?: IncidentDiagEvent[];
}

/** Severity for picking which turn a bundle headlines. Higher = worse. */
const SEVERITY: Record<IncidentClass, number> = {
  'outbound-loss': 4,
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
  if (phone.state === 'done' || phone.state === 'error') return 'ok';
  if (phone.state === 'cancelled') return 'cancelled';

  const phoneSeq = phone.seq ?? 0;
  if (daemon.exists) {
    // A turn log for this id means the prompt reached the Mac and the daemon began producing —
    // so it is never outbound-loss. Did the phone get everything the Mac wrote?
    if (daemon.terminated) return 'inbound-loss'; // Mac finished; phone never settled done
    if (daemon.maxSeq > phoneSeq) return 'inbound-loss'; // Mac wrote frames the phone never saw
    return 'pending'; // Mac still working, phone has caught up — no loss yet
  }

  // No turn log for this id: the prompt either never arrived, or arrived and hasn't produced
  // its first frame. The phone having GIVEN UP (or having routed the send to a frozen outbox)
  // is what turns "no record" into a real outbound loss.
  const settled =
    phone.state === 'timeout' ||
    phone.state === 'lost' ||
    phone.endedAt != null;
  if (phone.staleSend || phone.transport === 'outbox' || settled)
    return 'outbound-loss';
  return 'pending';
}

function isRecoverable(cls: IncidentClass): boolean {
  return cls === 'inbound-loss'; // the reply is on disk — a pull replays its tail
}

function noteFor(t: JoinedTurn): string {
  const { phone, daemon, requestId } = t;
  const id = requestId.slice(0, 8);
  switch (t.class) {
    case 'outbound-loss':
      return `Turn ${id} (${phone.kind}) left the phone ${
        phone.staleSend ? 'on a socket that only looked open' : 'via the outbox'
      } but the daemon's turn log has no record of it — the prompt never reached the Mac.`;
    case 'inbound-loss':
      return `The Mac ${
        daemon.terminated
          ? 'ran turn ' + id + ' to completion'
          : 'produced ' + daemon.maxSeq + ' frames for turn ' + id
      } (seq up to ${daemon.maxSeq}) but the phone settled '${phone.state}' at seq ${
        phone.seq ?? 0
      } — the reply is on disk and recoverable via a pull.`;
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
    if (f && SEVERITY[f.class] >= 1) return f;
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
  now?: () => number;
}

/** Join the phone ledger to the turn log and produce the bundle object (does not write it). */
export function buildIncidentBundle(
  opts: BuildIncidentOptions,
): IncidentBundle {
  const now = opts.now ?? Date.now;
  const turns: JoinedTurn[] = opts.ledger.map((phone) => {
    const st = opts.turnLogs.read(phone.requestId);
    const daemon: DaemonTurnView = {
      exists: st.exists,
      terminated: st.terminated,
      maxSeq: st.maxSeq,
      frameCount: st.frames.length,
    };
    const cls = classifyTurn(phone, daemon);
    return {
      requestId: phone.requestId,
      kind: phone.kind,
      class: cls,
      recoverable: isRecoverable(cls),
      phone,
      daemon,
    };
  });

  const offender = pickOffender(turns, opts.focusRequestId);
  const cls = offender?.class ?? 'ok';
  const verdict: IncidentVerdict = offender
    ? {
        class: offender.class,
        requestId: offender.requestId,
        phoneState: offender.phone.state,
        phoneSeq: offender.phone.seq,
        daemonMaxSeq: offender.daemon.maxSeq,
        daemonTerminated: offender.daemon.terminated,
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
  const findings = detectInvariants({
    turns: opts.ledger,
    snapshot: opts.snapshot,
    diag: opts.diag ?? [],
    now: now(),
  });
  const relevant = findings.filter(
    (f) =>
      f.scope === 'session' || (offender && f.requestId === offender.requestId),
  );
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
    timeline: opts.timeline,
    ...(opts.snapshot ? { snapshot: opts.snapshot } : {}),
    ...(opts.diag ? { phoneDiag: opts.diag } : {}),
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
