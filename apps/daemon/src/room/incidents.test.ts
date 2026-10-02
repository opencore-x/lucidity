import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncidentTurn } from '@lucidity/shared';
import type { LucidHarness } from '@lucidity/runtime';
import {
  classifyTurn,
  buildIncidentBundle,
  writeIncidentBundle,
  type DaemonTurnView,
  type IncidentBundle,
} from './incidents.js';
import { dispatchRequest, type DispatchDeps } from './client.js';
import { RoomTelemetry } from './telemetry.js';
import { TurnLogStore } from '../turnLog.js';

const rid = (n: number) =>
  `0190bd5e-6c3f-7abc-8def-${String(n).padStart(12, '0')}`;

function phone(
  over: Partial<IncidentTurn> & { requestId: string },
): IncidentTurn {
  return { kind: 'ask', startedAt: 1000, state: 'sent', ...over };
}

const daemon = (over: Partial<DaemonTurnView> = {}): DaemonTurnView => ({
  exists: false,
  terminated: false,
  maxSeq: 0,
  frameCount: 0,
  terminalType: null,
  ...over,
});

// ── classifyTurn — the join decides the class from requestId/seq/terminal, never the clock ──

test('history-unavailable: no turn log + the phone gave up or sent via a dead outbox', () => {
  assert.equal(
    classifyTurn(
      phone({ requestId: rid(1), state: 'lost', staleSend: true }),
      daemon(),
    ),
    'history-unavailable',
  );
  assert.equal(
    classifyTurn(
      phone({ requestId: rid(1), state: 'lost', transport: 'outbox' }),
      daemon(),
    ),
    'history-unavailable',
  );
  assert.equal(
    classifyTurn(phone({ requestId: rid(1), state: 'timeout' }), daemon()),
    'history-unavailable',
  );
});

test('inbound-loss: the Mac finished (or wrote more) but the phone settled short', () => {
  // Daemon terminated, phone never reached done.
  assert.equal(
    classifyTurn(
      phone({ requestId: rid(1), state: 'lost', seq: 2 }),
      daemon({ exists: true, terminated: true, maxSeq: 5, frameCount: 5 }),
    ),
    'inbound-loss',
  );
  // Daemon still open but ahead of the phone's seq high-water.
  assert.equal(
    classifyTurn(
      phone({ requestId: rid(1), state: 'streaming', seq: 3 }),
      daemon({ exists: true, terminated: false, maxSeq: 7, frameCount: 7 }),
    ),
    'inbound-loss',
  );
});

test('session-reset overrides delivery — a memoryless answer is its own class', () => {
  assert.equal(
    classifyTurn(
      phone({ requestId: rid(1), state: 'done', sessionReset: true, seq: 4 }),
      daemon({ exists: true, terminated: true, maxSeq: 4, frameCount: 4 }),
    ),
    'session-reset',
  );
});

test('delivered execution errors remain distinct from completed answers', () => {
  assert.equal(
    classifyTurn(
      phone({ requestId: rid(1), state: 'done' }),
      daemon({ exists: true, terminated: true, maxSeq: 3, frameCount: 3 }),
    ),
    'ok',
  );
  assert.equal(
    classifyTurn(
      phone({ requestId: rid(1), state: 'error' }),
      daemon({ exists: true, terminated: true, maxSeq: 1, frameCount: 1 }),
    ),
    'execution-error',
  );
  // A buffered ask completes with no turn log and no frames — must NOT read as history-unavailable.
  assert.equal(
    classifyTurn(
      phone({ requestId: rid(1), state: 'done', frames: 0 }),
      daemon(),
    ),
    'ok',
  );
});

test('cancelled and pending are neither delivered nor lost', () => {
  assert.equal(
    classifyTurn(phone({ requestId: rid(1), state: 'cancelled' }), daemon()),
    'cancelled',
  );
  // Sent, no log yet, phone hasn't given up — too early to call.
  assert.equal(
    classifyTurn(phone({ requestId: rid(1), state: 'sent' }), daemon()),
    'pending',
  );
  // Mac still working, phone caught up to its output.
  assert.equal(
    classifyTurn(
      phone({ requestId: rid(1), state: 'streaming', seq: 4 }),
      daemon({ exists: true, maxSeq: 4, frameCount: 4 }),
    ),
    'pending',
  );
});

// ── buildIncidentBundle — the join, the headline, and the verdict ──

function stubLogs(map: Record<string, DaemonTurnView>) {
  return {
    read(requestId: string) {
      const v = map[requestId] ?? daemon();
      return {
        exists: v.exists,
        terminated: v.terminated,
        maxSeq: v.maxSeq,
        frames: Array.from({ length: v.frameCount }, (_, i) => ({
          seq: i + 1,
        })),
      };
    },
  };
}

test('bundle headlines the most severe turn and states the offending requestId', () => {
  const ledger: IncidentTurn[] = [
    phone({ requestId: rid(1), state: 'lost', seq: 1 }), // inbound-loss
    phone({
      requestId: rid(2),
      state: 'lost',
      staleSend: true,
      transport: 'outbox',
    }), // history-unavailable
    phone({ requestId: rid(3), state: 'done' }), // ok
  ];
  const bundle = buildIncidentBundle({
    ledger,
    turnLogs: stubLogs({
      [rid(1)]: daemon({
        exists: true,
        terminated: true,
        maxSeq: 6,
        frameCount: 6,
      }),
    }),
    timeline: [],
    machine: 'Mac mini',
    now: () => 1_700_000_000_000,
  });
  assert.equal(bundle.class, 'inbound-loss'); // known recoverable output takes priority over missing history
  assert.equal(bundle.requestId, rid(1));
  assert.match(bundle.summary, /^inbound-loss: /);
  assert.ok(bundle.summary.includes(rid(1)));
  assert.equal(bundle.machine, 'Mac mini');
  assert.equal(bundle.turns.length, 3);
  assert.equal(
    bundle.turns.find((t) => t.requestId === rid(1))!.class,
    'inbound-loss',
  );
  assert.equal(
    bundle.turns.find((t) => t.requestId === rid(1))!.recoverable,
    true,
  );
});

test('focusRequestId overrides severity — the flagged turn is headlined', () => {
  const ledger: IncidentTurn[] = [
    phone({ requestId: rid(1), state: 'lost', seq: 1 }), // inbound-loss (flagged)
    phone({ requestId: rid(2), state: 'lost', staleSend: true }), // history-unavailable (worse)
  ];
  const bundle = buildIncidentBundle({
    ledger,
    turnLogs: stubLogs({
      [rid(1)]: daemon({
        exists: true,
        terminated: true,
        maxSeq: 6,
        frameCount: 6,
      }),
    }),
    timeline: [],
    machine: 'Mac',
    focusRequestId: rid(1),
    now: () => 1,
  });
  assert.equal(bundle.requestId, rid(1));
  assert.equal(bundle.class, 'inbound-loss');
});

test('a clean ledger yields a no-incident bundle', () => {
  const bundle = buildIncidentBundle({
    ledger: [phone({ requestId: rid(1), state: 'done' })],
    turnLogs: stubLogs({}),
    timeline: [],
    machine: 'Mac',
    now: () => 1,
  });
  assert.equal(bundle.class, 'ok');
  assert.equal(bundle.requestId, null);
  assert.equal(bundle.findings.length, 0);
  assert.match(bundle.summary, /no incident/);
});

test('detector findings flow into the bundle and tag the summary (#314 step 3)', () => {
  const bundle = buildIncidentBundle({
    ledger: [phone({ requestId: rid(1), state: 'lost', staleSend: true })], // history-unavailable
    turnLogs: stubLogs({}),
    timeline: [],
    machine: 'Mac',
    // Socket open but the daemon isn't in the room → explains WHY every turn is lost.
    snapshot: { status: 'open', daemonConnected: false, pongsSeen: 3 },
    diag: [{ at: 5, kind: 'stale-send', requestId: rid(1) }],
    now: () => 1,
  });
  assert.equal(bundle.class, 'history-unavailable');
  assert.ok(bundle.findings.some((f) => f.invariant === 'WRONG_ROOM'));
  assert.match(bundle.summary, /\[WRONG_ROOM\]/);
  assert.equal(bundle.snapshot?.daemonConnected, false);
  assert.equal(bundle.phoneDiag?.length, 1);
});

// ── Terminal-type awareness + the focus frame tail (#178) ──

// A turn-log stub that returns real typed frames for one turn, so terminalType + focus resolve.
function framesLog(frames: Array<Record<string, unknown> & { seq: number }>) {
  const maxSeq = frames.reduce((m, f) => Math.max(m, f.seq), 0);
  const terminated = frames.some((f) =>
    ['done', 'error', 'cancelled'].includes(f.type as string),
  );
  return { read: () => ({ exists: true, terminated, maxSeq, frames }) };
}

test('an error terminal is a dead turn, not a recoverable reply', () => {
  const bundle = buildIncidentBundle({
    ledger: [phone({ requestId: rid(1), state: 'lost', seq: 9 })],
    turnLogs: framesLog([
      { seq: 8, type: 'delta', text: 'working' },
      { seq: 9, type: 'tool_call', name: 'Bash' },
      {
        seq: 10,
        type: 'error',
        message: 'Lucid restarted before finishing this turn.',
      },
    ]),
    timeline: [],
    machine: 'Mac',
    focusRequestId: rid(1),
    now: () => 1,
  });
  assert.equal(bundle.class, 'inbound-loss');
  assert.equal(bundle.verdict.terminalType, 'error');
  assert.equal(bundle.verdict.recoverable, false); // an error terminal is not "pullable"
  assert.match(bundle.verdict.note, /Inspect workspace and provider state/);
  assert.equal(bundle.focus?.missed[0]?.seq, 10);
  assert.equal(bundle.focus?.missed[0]?.type, 'error');
  assert.match(bundle.focus?.missed[0]?.preview ?? '', /restarted/);
});

test('a done terminal is recoverable, and focus lists exactly the missed frames', () => {
  const bundle = buildIncidentBundle({
    ledger: [phone({ requestId: rid(1), state: 'lost', seq: 2 })],
    turnLogs: framesLog([
      { seq: 1, type: 'delta', text: 'a' },
      { seq: 2, type: 'delta', text: 'b' },
      { seq: 3, type: 'tool_call', name: 'Edit' },
      { seq: 4, type: 'done', text: 'the answer' },
    ]),
    timeline: [],
    machine: 'Mac',
    focusRequestId: rid(1),
    now: () => 1,
  });
  assert.equal(bundle.verdict.terminalType, 'done');
  assert.equal(bundle.verdict.recoverable, true);
  assert.deepEqual(
    bundle.focus?.missed.map((f) => f.seq),
    [3, 4], // exactly the frames past the phone's seq high-water (2)
  );
  assert.equal(bundle.focus?.frames.length, 4);
  assert.match(bundle.verdict.note, /recoverable via a pull/);
});

test('RECOVERY_STALL: a pulled, abandoned turn the Mac finished is named in the bundle (#178)', () => {
  const bundle = buildIncidentBundle({
    ledger: [
      phone({ requestId: rid(1), state: 'lost', endedAt: 2000, seq: 2, pulled: true }),
    ],
    turnLogs: framesLog([
      { seq: 1, type: 'delta', text: 'a' },
      { seq: 2, type: 'delta', text: 'b' },
      { seq: 3, type: 'done', text: 'the answer' },
    ]),
    timeline: [],
    machine: 'Mac',
    focusRequestId: rid(1),
    now: () => 1,
  });
  assert.equal(bundle.verdict.terminalType, 'done');
  assert.ok(
    bundle.findings.some(
      (f) => f.invariant === 'RECOVERY_STALL' && f.requestId === rid(1),
    ),
  );
  assert.match(bundle.summary, /\[RECOVERY_STALL\]/);
});

test('a historical session SUSPEND_GAP is context, not stapled onto the turn summary', () => {
  const bundle = buildIncidentBundle({
    ledger: [phone({ requestId: rid(1), state: 'lost', seq: 1 })], // inbound-loss offender
    turnLogs: stubLogs({
      [rid(1)]: daemon({ exists: true, terminated: true, maxSeq: 6, frameCount: 6 }),
    }),
    timeline: [],
    machine: 'Mac',
    // Healthy live socket — nothing about the connection STATE tripped, only a past freeze.
    snapshot: { status: 'open', daemonConnected: true, pongsSeen: 5, lastInboundAt: 1 },
    diag: [{ at: 5, kind: 'suspend', detail: 'resumed after 120s suspended' }],
    now: () => 1,
  });
  assert.ok(bundle.findings.some((f) => f.invariant === 'SUSPEND_GAP')); // still recorded as context
  assert.doesNotMatch(bundle.summary, /SUSPEND_GAP/); // but not presented as this turn's cause
});

// ── writeIncidentBundle — durable, sortable, never throws ──

test('writeIncidentBundle writes a sortable file and round-trips', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-incidents-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const bundle = {
    summary: 's',
    class: 'inbound-loss',
    requestId: rid(1),
    turns: [],
  } as unknown as IncidentBundle;
  const path = writeIncidentBundle(bundle, dir, () => 1_700_000_000_000);
  assert.ok(path);
  assert.ok(path!.endsWith('.json'));
  assert.ok(!path!.includes(':')); // colons stripped so it's filesystem-safe
  const round = JSON.parse(readFileSync(path!, 'utf8'));
  assert.equal(round.summary, 's');
});

test('writeIncidentBundle never throws on an unwritable dir', () => {
  // A directory whose parent is a regular FILE. mkdir fails ENOTDIR here on every
  // platform, immediately.
  //
  // This used to be '/proc/nonexistent/incidents', which only works because macOS
  // has no /proc. On Linux `mkdirSync(..., { recursive: true })` under procfs does
  // not fail — it BLOCKS, forever. That single call is what hung the whole daemon
  // suite on CI runners: 213 tests that pass in ~7s locally, and a step that sat
  // until it was cancelled. --test-force-exit didn't help because the hang is
  // inside a test rather than after the run.
  const base = mkdtempSync(join(tmpdir(), 'lucid-unwritable-'));
  after(() => rmSync(base, { recursive: true, force: true }));
  const notADir = join(base, 'file');
  writeFileSync(notADir, 'x');

  const path = writeIncidentBundle(
    {} as IncidentBundle,
    join(notADir, 'incidents'),
    () => 1,
  );
  assert.equal(path, null);
});

// ── dispatchRequest end-to-end — the phone's frame in, a bundle on disk out ──

const fakeHarness = (): LucidHarness =>
  ({
    ask: async () => ({ text: '', sessionId: 's', costUsd: 0 }),
    askStream: async function* () {},
    briefing: async () => ({ text: '', costUsd: 0 }),
    briefingStream: async function* () {},
    journal: async () => ({ entries: [], nextBefore: undefined }),
  }) as unknown as LucidHarness;

test('an incident request joins the turn log and writes a bundle', async () => {
  const turnsDir = mkdtempSync(join(tmpdir(), 'lucid-turns-'));
  const incidentsDir = mkdtempSync(join(tmpdir(), 'lucid-incidents-'));
  after(() => {
    rmSync(turnsDir, { recursive: true, force: true });
    rmSync(incidentsDir, { recursive: true, force: true });
  });
  const turnLogs = new TurnLogStore({ dir: turnsDir });
  // Turn rid(1) ran to completion on the Mac (seq 1..3, terminal done).
  turnLogs.append(rid(1), { type: 'delta', requestId: rid(1), text: 'he' });
  turnLogs.append(rid(1), { type: 'delta', requestId: rid(1), text: 'llo' });
  turnLogs.append(rid(1), { type: 'done', requestId: rid(1), text: 'hello' });

  const sent: Record<string, unknown>[] = [];
  const deps: DispatchDeps = {
    harness: fakeHarness(),
    askContext: async () => ({}) as never,
    briefingContext: async () => ({}) as never,
    send: (o) => sent.push(o as Record<string, unknown>),
    sendRaw: () => {},
    turnLogs,
    telemetry: new RoomTelemetry(),
    machine: 'Mac mini',
    incidentsDir,
  };

  const req = {
    id: rid(99),
    kind: 'incident',
    ledger: [
      // Phone gave up at seq 1 though the Mac finished at seq 3 → inbound-loss, recoverable.
      {
        requestId: rid(1),
        kind: 'ask',
        startedAt: 1000,
        state: 'lost',
        seq: 1,
        frames: 1,
      },
      // Never reached the Mac (no log) and the send was stale → history-unavailable.
      {
        requestId: rid(2),
        kind: 'code',
        startedAt: 2000,
        state: 'lost',
        staleSend: true,
        transport: 'outbox',
      },
    ],
    reason: 'manual tap',
  };
  await dispatchRequest(JSON.stringify(req), deps);

  // Acked back to the phone with the class it found.
  const ack = sent.find((m) => m.kind === 'incident');
  assert.ok(ack, 'expected an incident ack');
  assert.equal(ack!.written, true);
  assert.equal(ack!.requestId, rid(99));
  assert.match(String(ack!.summary), /inbound-loss/);

  // A bundle landed on disk with the correct join.
  const files = readdirSync(incidentsDir).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 1);
  const bundle = JSON.parse(
    readFileSync(join(incidentsDir, files[0]!), 'utf8'),
  );
  assert.equal(bundle.class, 'inbound-loss');
  assert.equal(bundle.requestId, rid(1));
  assert.equal(bundle.machine, 'Mac mini');
  assert.equal(bundle.reason, 'manual tap');
  const a = bundle.turns.find(
    (t: { requestId: string }) => t.requestId === rid(1),
  );
  assert.equal(a.class, 'inbound-loss');
  assert.equal(a.daemon.maxSeq, 3);
  assert.equal(a.daemon.terminated, true);
});


test('current execution failures take priority over expired history', () => {
  const bundle = buildIncidentBundle({
    ledger: [phone({ requestId: rid(1), state: 'lost' }), phone({ requestId: rid(2), state: 'error', startedAt: 2000 })],
    turnLogs: { read: (id) => ({ exists: id === rid(2), terminated: id === rid(2), maxSeq: id === rid(2) ? 1 : 0,
      frames: id === rid(2) ? [{ seq: 1, type: 'error', message: 'Native thread already busy' }] : [] }) },
    timeline: [], machine: 'Mac',
  });
  assert.equal(bundle.class, 'execution-error');
  assert.equal(bundle.requestId, rid(2));
  assert.match(bundle.verdict.note, /already busy/);
  assert.equal(bundle.turns[0]?.class, 'history-unavailable');
});
