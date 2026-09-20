import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CardStore, SyncFailure, type CardStoreRecord } from './card-store';
import {
  DEFAULT_CARD_PREFERENCES,
  applyStudioCommand,
  buildHabitHistory,
  habitContributionSummary,
  type StudioSnapshot,
  type StudioOperation,
  type StudioAcknowledgment,
} from '@lucidity/shared';

const initial = (): StudioSnapshot => ({
  revision: 0,
  preferences: structuredClone(DEFAULT_CARD_PREFERENCES),
  habits: [],
  focus: { active: null, history: [] },
  today: '2026-09-17',
  refreshedAt: '2026-09-17T00:00:00Z',
});
const operation = (
  changes: Extract<StudioOperation['command'], { type: 'preferences' }>['changes']
): StudioOperation => ({ version: 1, id: randomUUID(), command: { type: 'preferences', changes } });
const add = () => operation([{ type: 'add', id: 'habits' }]);
const remove = () => operation([{ type: 'remove', id: 'habits' }]);
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
async function setup() {
  let disk: CardStoreRecord | null = null;
  let gate: Promise<void> | undefined;
  let fail = false;
  const storage = {
    read: async () => structuredClone(disk),
    write: async (record: CardStoreRecord) => {
      if (gate) await gate;
      if (fail) throw new Error('disk full');
      disk = structuredClone(record);
    },
  };
  const store = new CardStore(storage);
  store.setActive(true);
  await store.hydrate();
  await store.receive(initial());
  return {
    store,
    storage,
    setGate: (value?: Promise<void>) => {
      gate = value;
    },
    fail: (value: boolean) => {
      fail = value;
    },
  };
}
function server() {
  let data = initial();
  const receipts = new Map<string, StudioAcknowledgment>();
  return {
    get data() {
      return data;
    },
    send: async (op: StudioOperation) => {
      if (!receipts.has(op.id)) {
        data = { ...applyStudioCommand(data, op.command), revision: data.revision + 1 };
        receipts.set(op.id, { id: op.id, revision: data.revision, preferences: data.preferences });
      }
      return receipts.get(op.id)!;
    },
  };
}

test('both habit views share offline check-ins and undo after restart; faces are per habit', async () => {
  const { store, storage } = await setup();
  const id = randomUUID();
  const today = initial().today;
  await store.receive({
    ...initial(),
    habits: [
      {
        id,
        name: 'Read',
        goal: '',
        color: 'berry',
        archived: false,
        createdAt: today + 'T00:00:00Z',
        updatedAt: today + 'T00:00:00Z',
        days: [],
        history: buildHabitHistory([], today),
      },
    ],
  });
  const check: StudioOperation = {
    version: 1,
    id: randomUUID(),
    command: { type: 'check-in', habitId: id, day: today, checked: true, timeZone: 'UTC' },
  };
  await store.enqueue(check);
  await store.setFace(`habit-contributions:${id}`, 'act', 'glance');
  await store.setFace('habits', 'glance', 'act');
  await store.flush(async () => {
    throw new Error('offline');
  });
  const restarted = new CardStore(storage);
  restarted.setActive(true);
  await restarted.hydrate();
  const view = restarted.getSnapshot();
  assert.deepEqual(view.data!.habits[0]!.days, [today]);
  assert.equal(habitContributionSummary(view.data!.habits[0]!, today, 'UTC')!.total, 1);
  assert.equal(view.faces[`habit-contributions:${id}`]!.face, 'act');
  assert.equal(view.faces.habits!.face, 'glance');
  assert.equal(view.data!.habits[0]!.color, 'berry');
  await restarted.enqueue({
    ...check,
    id: randomUUID(),
    command: {
      ...check.command,
      type: 'check-in',
      habitId: id,
      day: today,
      timeZone: 'UTC',
      checked: false,
    },
  });
  assert.deepEqual(restarted.getSnapshot().data!.habits[0]!.days, []);
  assert.equal(
    habitContributionSummary(restarted.getSnapshot().data!.habits[0]!, today, 'UTC')!.total,
    0
  );
});

test('a tap updates the view before local persistence, with no premature saved claim', async () => {
  const { store, setGate } = await setup();
  const gate = deferred();
  setGate(gate.promise);
  const save = store.enqueue(add());
  assert.ok(store.getSnapshot().data!.preferences.order.includes('habits'));
  assert.equal(store.getSnapshot().pending, 0);
  gate.resolve();
  await save;
  assert.equal(store.getSnapshot().pending, 1);
});

test('offline edits survive process restart and synchronize exactly once', async () => {
  const { store, storage } = await setup();
  await store.enqueue(add());
  await store.flush(async () => {
    throw new Error('offline');
  });
  const restarted = new CardStore(storage);
  restarted.setActive(true);
  await restarted.hydrate();
  assert.ok(restarted.getSnapshot().data!.preferences.order.includes('habits'));
  const remote = server();
  await restarted.flush(remote.send);
  assert.equal(restarted.getSnapshot().pending, 0);
  assert.deepEqual(restarted.getSnapshot().data!.preferences, remote.data.preferences);
});

test('a lost acknowledgment retries the same ID without undoing a newer device edit', async () => {
  const { store } = await setup();
  const remote = server();
  const op = add();
  await store.enqueue(op);
  await store.flush(async (request) => {
    await remote.send(request);
    throw new Error('lost response');
  });
  await remote.send(remove()); // A second device changes the same setting after the first commit.
  await store.receive(remote.data);
  await store.flush(remote.send);
  assert.equal(store.getSnapshot().pending, 0);
  assert.ok(!store.getSnapshot().data!.preferences.order.includes('habits'));
  assert.equal(remote.data.revision, 2);
});

test('rapid add/remove and a delayed response preserve the final local intent', async () => {
  const { store } = await setup();
  const remote = server();
  const gate = deferred();
  await store.enqueue(add());
  const flush = store.flush(async (op) => {
    await gate.promise;
    return remote.send(op);
  });
  await store.enqueue(remove());
  assert.ok(!store.getSnapshot().data!.preferences.order.includes('habits'));
  gate.resolve();
  await flush;
  assert.deepEqual(store.getSnapshot().data!.preferences, remote.data.preferences);
  assert.ok(!remote.data.preferences.order.includes('habits'));
});

test('an older read cannot overwrite a confirmed mutation even if it finishes afterward', async () => {
  const { store } = await setup();
  const remote = server();
  const readGeneration = store.readGeneration;
  await store.enqueue(add());
  await store.flush(remote.send);
  await store.receive(initial(), readGeneration);
  assert.ok(store.getSnapshot().data!.preferences.order.includes('habits'));
});

test('a refresh reapplies unsynced local changes', async () => {
  const { store } = await setup();
  await store.enqueue(add());
  await store.receive({
    ...initial(),
    preferences: { ...DEFAULT_CARD_PREFERENCES, order: ['today'] },
  });
  assert.deepEqual(store.getSnapshot().data!.preferences.order, ['today', 'habits']);
});

test('disk-full failure rolls back only unsaved intent and keeps earlier durable work', async () => {
  const { store, fail } = await setup();
  await store.enqueue(add());
  fail(true);
  await assert.rejects(store.enqueue(remove()), /disk full/);
  assert.ok(store.getSnapshot().data!.preferences.order.includes('habits'));
  assert.equal(store.getSnapshot().pending, 1);
  assert.ok(store.getSnapshot().storageError);
  fail(false);
  await store.enqueue(remove());
  assert.ok(!store.getSnapshot().storageError);
});

test('failed acknowledgment persistence keeps the operation available for safe retry', async () => {
  const { store, fail, storage } = await setup();
  const remote = server();
  await store.enqueue(add());
  fail(true);
  await store.flush(remote.send);
  assert.equal(store.getSnapshot().pending, 1);
  fail(false);
  const restarted = new CardStore(storage);
  restarted.setActive(true);
  await restarted.hydrate();
  await restarted.flush(remote.send);
  assert.equal(remote.data.revision, 1);
  assert.equal(restarted.getSnapshot().pending, 0);
});

test('rejected changes remain recoverable and only their entity is blocked', async () => {
  const { store } = await setup();
  const remote = server();
  await store.enqueue(add());
  await store.enqueue(remove());
  await store.flush(async () => {
    throw new SyncFailure('Not permitted', 403);
  });
  assert.equal(store.getSnapshot().failures.length, 1);
  assert.equal(store.getSnapshot().pending, 1);
  await store.discardFailure(store.getSnapshot().failures[0]!.id);
  await store.flush(remote.send);
  assert.equal(store.getSnapshot().pending, 0);
});

test('expired authentication retains work; deactivated account never starts a send', async () => {
  const { store } = await setup();
  await store.enqueue(add());
  await store.flush(async () => {
    throw new SyncFailure('Sign in', 401);
  });
  assert.ok(store.getSnapshot().authRequired);
  store.setActive(false);
  await store.flush(async () => {
    assert.fail('must not send as another account');
  });
  assert.equal(store.getSnapshot().pending, 1);
});

test('a viewed face persists locally without changing account default or queuing a write', async () => {
  const { store, storage } = await setup();
  await store.setFace('habits', 'glance', 'act');
  const restarted = new CardStore(storage);
  await restarted.hydrate();
  assert.equal(restarted.getSnapshot().faces.habits!.face, 'glance');
  assert.equal(restarted.getSnapshot().data!.preferences.styles.habits, 'act');
  assert.equal(restarted.getSnapshot().pending, 0);
});

test('invalid durable storage is not silently replaced by an empty queue', async () => {
  let writes = 0;
  const store = new CardStore({
    read: async () => ({ version: 99 }),
    write: async () => {
      writes++;
    },
  });
  store.setActive(true);
  await store.hydrate();
  await assert.rejects(store.enqueue(add()));
  await assert.rejects(store.retryFailures());
  assert.equal(writes, 0);
  assert.ok(store.getSnapshot().storageError);
});
