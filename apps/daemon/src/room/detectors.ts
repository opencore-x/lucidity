import type {
  IncidentTurn,
  IncidentSnapshot,
  IncidentDiagEvent,
} from '@lucidity/shared';

/**
 * Invariant detectors (#314, step 3): the connection failure patterns already diagnosed by hand,
 * codified as runtime assertions that raise a typed finding when their (tight) condition holds.
 * These sharpen an incident bundle beyond its coarse class — "outbound-loss" becomes "outbound-loss,
 * and the socket is open onto a room the daemon isn't in (WRONG_ROOM)". A detector that cries wolf
 * is worse than none, so every condition here mirrors one the phone/daemon already acts on, and only
 * invariants that have actually been seen to fail are encoded (each cites the bug it came from).
 *
 * Pure and side-effect free: it reads the phone's ledger + snapshot + diag ring (shipped in the
 * incident frame) and returns findings. Turn-scoped findings carry the offending `requestId`.
 */

export type Invariant =
  | 'WRONG_ROOM' // socket open but the daemon isn't in this room (#89)
  | 'STALE_LIVE_SOCKET' // open, server echoes, yet our keepalives go unanswered (#146)
  | 'HALF_OPEN' // open + echoing, but no inbound frame for far too long (background-freeze zombie)
  | 'SUSPEND_GAP' // the JS timers froze — a keepalive fired long after its interval
  | 'DEADLINE_COLLISION' // a resume deadline fired and the turn answered from a fresh session (#139)
  | 'SESSION_SWAP' // the reply came back on a different session id than we sent as resume
  | 'RECOVERY_STALL'; // a pull was issued but the turn was still abandoned though the Mac finished it (#178)

export interface InvariantFinding {
  invariant: Invariant;
  /** 'session' = a whole-connection condition; 'turn' = tied to one request. */
  scope: 'session' | 'turn';
  requestId?: string;
  detail: string;
}

/** Session invariants that describe the connection STATE at incident time — they plausibly explain
 *  every loss in the same bundle, so they belong in the offending turn's one-line summary tag. A
 *  historical event (a past SUSPEND_GAP that may not have overlapped the turn at all) does not; it
 *  stays in the full `findings` list as context but is not stapled to a specific turn's verdict. */
export const SESSION_STATE_INVARIANTS: ReadonlySet<Invariant> = new Set<Invariant>([
  'WRONG_ROOM',
  'STALE_LIVE_SOCKET',
  'HALF_OPEN',
]);

export interface DetectorEvidence {
  turns: IncidentTurn[];
  snapshot?: IncidentSnapshot;
  diag: IncidentDiagEvent[];
  now: number;
  /** The requestIds the daemon's turn log shows finished with a real reply (`done`). Lets
   *  RECOVERY_STALL tell a stalled recovery from a turn that genuinely died — the phone ledger
   *  alone can't see the Mac's terminal type. Absent → RECOVERY_STALL stays silent. */
  daemonDone?: ReadonlySet<string>;
}

// Mirrors the phone's roomClient thresholds so the daemon reasons about the same lines the phone
// drew. STALE_INBOUND_MS = KEEPALIVE_MS (10s) + 5s; two unanswered keepalives is the panel's own
// "live but stale" line.
const STALE_INBOUND_MS = 15_000;
const UNANSWERED_KEEPALIVES = 2;

/** True only when the socket reads 'open' — every session-wide invariant here is a way for an
 *  "open" socket to be lying, so a non-open socket is just an honest disconnect, not an incident. */
function isOpen(snap?: IncidentSnapshot): boolean {
  return snap?.status === 'open';
}

function wrongRoom(snap?: IncidentSnapshot): InvariantFinding | null {
  if (!isOpen(snap) || snap?.daemonConnected !== false) return null;
  return {
    invariant: 'WRONG_ROOM',
    scope: 'session',
    detail:
      'The phone socket is open but the daemon is not present in this room (daemonConnected=false) — an env/room mismatch (cf #89). Every turn this session will look lost until the phone re-dials the room the daemon is in.',
  };
}

function staleLiveSocket(snap?: IncidentSnapshot): InvariantFinding | null {
  if (!isOpen(snap)) return null;
  if ((snap?.pongsSeen ?? 0) <= 0) return null; // server never echoed → silence is not proof of death
  if ((snap?.keepalivesSinceProof ?? 0) < UNANSWERED_KEEPALIVES) return null;
  return {
    invariant: 'STALE_LIVE_SOCKET',
    scope: 'session',
    detail: `The socket reads 'open' and the server has echoed before, yet ${snap!.keepalivesSinceProof} keepalives have gone unanswered — a half-open zombie the OS never RST'd (cf #146). Sends will vanish until it re-dials.`,
  };
}

function halfOpen(
  snap: IncidentSnapshot | undefined,
  now: number,
): InvariantFinding | null {
  if (!isOpen(snap)) return null;
  if ((snap?.pongsSeen ?? 0) <= 0) return null;
  const last = snap?.lastInboundAt;
  if (last == null || now - last <= STALE_INBOUND_MS) return null;
  return {
    invariant: 'HALF_OPEN',
    scope: 'session',
    detail: `No inbound frame for ${Math.round(
      (now - last) / 1000,
    )}s though the socket reads 'open' and the server echoes — the background-freeze signature (iOS suspended the timers; no onclose ever fired). The socket is dead but still shows connected.`,
  };
}

function suspendGap(diag: IncidentDiagEvent[]): InvariantFinding | null {
  // The phone already gates a `suspend` event on a keepalive firing >2× its interval late, so its
  // mere presence is the fingerprint — no re-derivation, no false positives from our side.
  const last = [...diag].reverse().find((e) => e.kind === 'suspend');
  if (!last) return null;
  return {
    invariant: 'SUSPEND_GAP',
    scope: 'session',
    detail: `The phone's JS timers were frozen (${
      last.detail ?? 'a keepalive fired long after its interval'
    }) — a background/lock suspend, not a network loss. A gap or timeout around this window is the freeze, and recovers on foreground.`,
  };
}

function deadlineCollisions(turns: IncidentTurn[]): InvariantFinding[] {
  // The daemon's resume deadline fired: the resume handle produced nothing in time, so the turn
  // answered from a fresh, memoryless session. `sessionReset` is the phone's record of that
  // `freshStart` — the exact #139 signature.
  return turns
    .filter((t) => t.sessionReset === true)
    .map((t) => ({
      invariant: 'DEADLINE_COLLISION' as const,
      scope: 'turn' as const,
      requestId: t.requestId,
      detail: `Turn ${t.requestId.slice(
        0,
        8,
      )} answered from a fresh, memoryless session — the resume handle produced nothing before the first-output deadline, so the daemon restarted it fresh (cf #139). The reply is real but has no memory of earlier turns; check whether the session was actually dead or just slow.`,
    }));
}

function sessionSwaps(turns: IncidentTurn[]): InvariantFinding[] {
  // Only decidable when the phone recorded both the resume it sent and the session id it got back.
  // Absent that data the detector stays silent rather than guessing.
  return turns
    .filter((t) => !!t.resume && !!t.sessionId && t.resume !== t.sessionId)
    .map((t) => ({
      invariant: 'SESSION_SWAP' as const,
      scope: 'turn' as const,
      requestId: t.requestId,
      detail: `Turn ${t.requestId.slice(0, 8)} was sent to resume session ${t.resume!.slice(
        0,
        8,
      )} but the reply came back on session ${t.sessionId!.slice(
        0,
        8,
      )} — the thread's memory silently swapped underneath it.`,
    }));
}

function recoveryStalls(
  turns: IncidentTurn[],
  daemonDone?: ReadonlySet<string>,
): InvariantFinding[] {
  // The sharpest #178 signal, now that the phone records pull outcomes: a turn we PULLED to
  // recover that still ended abandoned, while the Mac's log shows it finished with a real reply.
  // That is the recovery machinery failing on a turn that was on disk and pullable — distinct from
  // a turn that genuinely died (an `error` terminal, #179), which is why it's gated on `daemonDone`.
  if (!daemonDone) return [];
  return turns
    .filter(
      (t) =>
        t.pulled === true &&
        t.endedAt != null &&
        (t.state === 'lost' || t.state === 'timeout') &&
        daemonDone.has(t.requestId),
    )
    .map((t) => ({
      invariant: 'RECOVERY_STALL' as const,
      scope: 'turn' as const,
      requestId: t.requestId,
      detail: `Turn ${t.requestId.slice(
        0,
        8,
      )} was pulled to recover but still settled '${t.state}', even though the Mac's turn log shows it finished with a real reply (done). The recovery gave up on a turn that was on disk and pullable — the core of #178. The reply is not lost; a re-pull or a fresh app launch should surface it. Check what the pull returned (its "got=N" line in the ledger) against the daemon's frames.`,
    }));
}

/**
 * Run every invariant against the incident evidence and return the findings, session-wide first.
 * Empty when nothing tripped — the common, healthy case.
 */
export function detectInvariants(ev: DetectorEvidence): InvariantFinding[] {
  const session = [
    wrongRoom(ev.snapshot),
    staleLiveSocket(ev.snapshot),
    halfOpen(ev.snapshot, ev.now),
    suspendGap(ev.diag),
  ].filter((f): f is InvariantFinding => f !== null);
  return [
    ...session,
    ...deadlineCollisions(ev.turns),
    ...sessionSwaps(ev.turns),
    ...recoveryStalls(ev.turns, ev.daemonDone),
  ];
}
