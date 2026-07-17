import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  IncidentTurn,
  IncidentSnapshot,
  IncidentDiagEvent,
} from '@lucidity/shared';
import { detectInvariants, type Invariant } from './detectors.js';

const rid = (n: number) =>
  `0190bd5e-6c3f-7abc-8def-${String(n).padStart(12, '0')}`;

const NOW = 1_700_000_000_000;

function detect(over: {
  turns?: IncidentTurn[];
  snapshot?: IncidentSnapshot;
  diag?: IncidentDiagEvent[];
  now?: number;
}): Invariant[] {
  return detectInvariants({
    turns: over.turns ?? [],
    snapshot: over.snapshot,
    diag: over.diag ?? [],
    now: over.now ?? NOW,
  }).map((f) => f.invariant);
}

// A snapshot of a healthy, live socket — the baseline that must trip nothing.
const healthy: IncidentSnapshot = {
  status: 'open',
  daemonConnected: true,
  keepalivesSinceProof: 0,
  pongsSeen: 12,
  lastInboundAt: NOW - 2_000,
};

test('healthy snapshot trips no invariant — the detector does not cry wolf', () => {
  assert.deepEqual(detect({ snapshot: healthy }), []);
});

test('WRONG_ROOM: open but the daemon is not in the room (#89)', () => {
  assert.deepEqual(
    detect({ snapshot: { ...healthy, daemonConnected: false } }),
    ['WRONG_ROOM'],
  );
  // Not open → an honest disconnect, not an incident.
  assert.deepEqual(
    detect({ snapshot: { status: 'connecting', daemonConnected: false } }),
    [],
  );
});

test('STALE_LIVE_SOCKET: open + echoing but keepalives unanswered (#146)', () => {
  assert.deepEqual(
    detect({ snapshot: { ...healthy, keepalivesSinceProof: 2 } }),
    ['STALE_LIVE_SOCKET'],
  );
  // One unanswered keepalive is tolerated (a single dropped echo).
  assert.deepEqual(
    detect({ snapshot: { ...healthy, keepalivesSinceProof: 1 } }),
    [],
  );
  // Server never echoed → silence is not proof of death, so no false positive.
  assert.deepEqual(
    detect({ snapshot: { ...healthy, pongsSeen: 0, keepalivesSinceProof: 5 } }),
    [],
  );
});

test('HALF_OPEN: open + echoing but no inbound for far too long', () => {
  assert.deepEqual(
    detect({ snapshot: { ...healthy, lastInboundAt: NOW - 20_000 } }),
    ['HALF_OPEN'],
  );
  // Just under the staleness line → not yet half-open.
  assert.deepEqual(
    detect({ snapshot: { ...healthy, lastInboundAt: NOW - 10_000 } }),
    [],
  );
});

test('SUSPEND_GAP: a suspend event in the diag ring is the freeze fingerprint', () => {
  const diag: IncidentDiagEvent[] = [
    { at: NOW - 30_000, kind: 'keepalive' },
    {
      at: NOW - 5_000,
      kind: 'suspend',
      detail: 'resumed after 180s suspended',
    },
  ];
  assert.deepEqual(detect({ snapshot: healthy, diag }), ['SUSPEND_GAP']);
  assert.deepEqual(
    detect({ snapshot: healthy, diag: [{ at: NOW, kind: 'keepalive' }] }),
    [],
  );
});

test('DEADLINE_COLLISION: a turn that answered from a fresh session (#139)', () => {
  const turns: IncidentTurn[] = [
    {
      requestId: rid(1),
      kind: 'ask',
      startedAt: 1000,
      state: 'done',
      sessionReset: true,
    },
    { requestId: rid(2), kind: 'ask', startedAt: 1000, state: 'done' },
  ];
  const found = detectInvariants({
    turns,
    diag: [],
    now: NOW,
    snapshot: healthy,
  });
  const dc = found.filter((f) => f.invariant === 'DEADLINE_COLLISION');
  assert.equal(dc.length, 1);
  assert.equal(dc[0]!.requestId, rid(1));
  assert.equal(dc[0]!.scope, 'turn');
});

test('SESSION_SWAP: reply on a different session id than we sent as resume', () => {
  const turns: IncidentTurn[] = [
    {
      requestId: rid(1),
      kind: 'ask',
      startedAt: 1000,
      state: 'done',
      resume: 'sess-A',
      sessionId: 'sess-B',
    },
    // Same id → no swap.
    {
      requestId: rid(2),
      kind: 'ask',
      startedAt: 1000,
      state: 'done',
      resume: 'sess-C',
      sessionId: 'sess-C',
    },
    // Missing data → silent, not a guess.
    {
      requestId: rid(3),
      kind: 'ask',
      startedAt: 1000,
      state: 'done',
      sessionId: 'sess-D',
    },
  ];
  const found = detectInvariants({
    turns,
    diag: [],
    now: NOW,
    snapshot: healthy,
  });
  const swaps = found.filter((f) => f.invariant === 'SESSION_SWAP');
  assert.equal(swaps.length, 1);
  assert.equal(swaps[0]!.requestId, rid(1));
});

test('RECOVERY_STALL: pulled + abandoned though the Mac finished it (#178)', () => {
  const turns: IncidentTurn[] = [
    // pulled, still lost, and the Mac shows done → a stalled recovery
    { requestId: rid(1), kind: 'code', startedAt: 1000, endedAt: 2000, state: 'lost', pulled: true },
    // pulled + lost but the Mac did NOT finish it (it died) → not a stall, stays silent
    { requestId: rid(2), kind: 'code', startedAt: 1000, endedAt: 2000, state: 'lost', pulled: true },
    // lost + Mac done but never pulled → an ordinary inbound-loss, not a recovery failure
    { requestId: rid(3), kind: 'code', startedAt: 1000, endedAt: 2000, state: 'lost' },
  ];
  const found = detectInvariants({
    turns,
    diag: [],
    now: NOW,
    snapshot: healthy,
    daemonDone: new Set([rid(1), rid(3)]),
  });
  const stalls = found.filter((f) => f.invariant === 'RECOVERY_STALL');
  assert.equal(stalls.length, 1);
  assert.equal(stalls[0]!.requestId, rid(1));
  assert.equal(stalls[0]!.scope, 'turn');
  // Without the daemon-done set the detector can't tell a stall from a dead turn → silent.
  const blind = detectInvariants({ turns, diag: [], now: NOW, snapshot: healthy });
  assert.equal(blind.filter((f) => f.invariant === 'RECOVERY_STALL').length, 0);
});

test('several invariants co-fire, session-wide first', () => {
  const found = detectInvariants({
    turns: [
      {
        requestId: rid(1),
        kind: 'ask',
        startedAt: 1000,
        state: 'done',
        sessionReset: true,
      },
    ],
    snapshot: { ...healthy, daemonConnected: false },
    diag: [{ at: NOW, kind: 'suspend', detail: 'resumed after 90s suspended' }],
    now: NOW,
  });
  const names = found.map((f) => f.invariant);
  assert.deepEqual(names, ['WRONG_ROOM', 'SUSPEND_GAP', 'DEADLINE_COLLISION']);
  assert.equal(found[0]!.scope, 'session');
  assert.equal(found.at(-1)!.scope, 'turn');
});

test('no snapshot + no diag → no session invariants, only turn ones', () => {
  assert.deepEqual(
    detect({
      turns: [
        {
          requestId: rid(1),
          kind: 'ask',
          startedAt: 1000,
          state: 'done',
          sessionReset: true,
        },
      ],
    }),
    ['DEADLINE_COLLISION'],
  );
});
