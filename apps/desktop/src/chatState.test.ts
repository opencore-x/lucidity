import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { ChatStateStore, mergeMessages } from './chatState.js';
import type { DesktopBridge, HostEvent } from './protocol.js';
import type { MessageWithAuthor } from '@lucidity/shared';
const alice = uuidv7(), bob = uuidv7(), thread = uuidv7(), other = uuidv7();
const message = (content = 'Hello', senderUserId = bob): MessageWithAuthor => ({ id: uuidv7(), conversationId: thread, senderUserId, senderKind: 'human', content, createdAt: new Date(), authorName: senderUserId === alice ? 'Alice' : 'Bob', authorHandle: senderUserId === alice ? 'alice' : 'bob', authorAvatarUrl: null });
function fixture() {
  let listener: (event: HostEvent) => void = () => {}, blocked = false, lose = false;
  let joinedVersion: number | null | undefined;
  const peer = { id: bob, name: 'Bob', handle: 'bob', avatarUrl: null };
  const members = [{ id: alice, name: 'Alice', handle: 'alice', avatarUrl: null }, peer];
  const rows = [message()], calls: { method: string; input: any }[] = [], storage = new Map<string, string>();
  const bridge = { subscribe(fn: typeof listener) { listener = fn; return () => { listener = () => {}; }; }, platform: 'darwin', async request(method: string, input: any) {
    calls.push({ method, input });
    if (method === 'chatMe') return { id: alice, name: 'Alice', handle: 'alice', avatarUrl: null };
    if (method === 'chatList') {
      const direct = { otherUser: peer, unreadCount: 1, createdAt: new Date(), lastMessage: null };
      const group = { id: thread, kind: 'group', title: 'Review', canMessage: true, joinedVersion, members, unreadCount: 0, lastMessage: null };
      return [...(joinedVersion === null ? [] : [joinedVersion === undefined ? { id: thread, ...direct } : group]), { id: other, ...direct }];
    }
    if (method === 'chatSafety') return { blockedByMe: blocked, canMessage: !blocked };
    if (method === 'chatMessages') return rows.slice();
    if (method === 'chatReceipts') return [];
    if (method === 'chatRead') return { read: 1 };
    if (method === 'chatTyping') return { notified: 1 };
    if (method === 'chatSend') {
      let row = rows.find(row => row.id === input.id);
      if (!row) { row = { ...message(input.content, alice), id: input.id }; rows.push(row); }
      if (lose) { lose = false; throw Error('Response lost'); }
      const { authorName, authorHandle, authorAvatarUrl, ...saved } = row;
      return saved;
    }
    throw Error(`Unexpected ${method}`);
  } } as DesktopBridge;
  const disk = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } };
  const store = new ChatStateStore(alice, bridge, disk);
  return { store, bridge, disk, rows, calls, group: (version: number | null) => { joinedVersion = version; },
    emit: (event: HostEvent) => listener(event), block: () => { blocked = true; }, lose: () => { lose = true; } };
}
const settled = () => new Promise(resolve => setTimeout(resolve, 20));
test('a saved message is shown immediately with the current author before any history refresh', async () => {
  const f = fixture(); await f.store.refresh(); await f.store.load(thread);
  f.store.draft(thread, { text: 'Saved on first try' }); await f.store.send(thread);
  const state = f.store.getSnapshot();
  assert.equal(state.outgoing.length, 0);
  assert.deepEqual(state.threads[thread].messages.at(-1), f.rows.at(-1));
  assert.equal(f.calls.filter(call => call.method === 'chatSend').length, 1);
  assert.equal(f.calls.filter(call => call.method === 'chatMessages').length, 1);
  f.store.dispose();
});
test('refreshes and incoming frames never mark unread messages as read', async () => {
  const f = fixture(); f.store.start(); await f.store.refresh(); await f.store.load(thread);
  f.rows.push(message('Incoming'));
  f.emit({ type: 'chat', accountId: alice, event: { type: 'message', conversationId: thread, message: f.rows.at(-1)! } });
  await settled(); assert.equal(f.store.getSnapshot().threads[thread].messages.length, 2);
  assert.equal(f.calls.filter(call => call.method === 'chatRead').length, 0);
  await f.store.read(thread, [f.rows.at(-1)!.id]); await f.store.read(thread, [f.rows.at(-1)!.id]);
  assert.equal(f.calls.filter(call => call.method === 'chatRead').length, 1); f.store.dispose();
});
test('drafts and uncertain sends survive conversation changes and restart with one message identity', async () => {
  const f = fixture(); await f.store.refresh(); await f.store.load(thread);
  f.store.draft(thread, { text: 'First draft', reply: f.rows[0] }); f.store.draft(other, { text: 'Other draft' });
  f.lose(); await f.store.send(thread);
  const pending = f.store.getSnapshot().outgoing[0]; assert.match(pending.error!, /Response lost/);
  assert.equal(f.store.getSnapshot().drafts[other].text, 'Other draft');
  const restored = new ChatStateStore(alice, f.bridge, f.disk);
  assert.deepEqual(restored.getSnapshot().outgoing, []);
  await restored.retry(pending.id);
  assert.deepEqual(f.calls.filter(call => call.method === 'chatSend').map(call => call.input.id), [pending.id, pending.id]);
  assert.equal(restored.getSnapshot().drafts[other].text, 'Other draft');
  assert.equal(f.rows.filter(row => row.content === 'First draft').length, 1);
  assert.equal(restored.getSnapshot().outgoing.length, 0);
  assert.equal(new ChatStateStore(bob, f.bridge, f.disk).getSnapshot().outgoing.length, 0);
  assert.deepEqual(new ChatStateStore(bob, f.bridge, f.disk).getSnapshot().drafts, {});
  f.store.dispose(); restored.dispose();
});
test('blocked access clears loaded content and disables sending', async () => {
  const f = fixture(); await f.store.refresh(); await f.store.load(thread); f.block(); await f.store.load(thread);
  assert.equal(f.store.getSnapshot().threads[thread].messages.length, 0);
  f.store.draft(thread, { text: 'Do not send' }); await f.store.send(thread);
  assert.equal(f.calls.some(call => call.method === 'chatSend'), false); f.store.dispose();
});
test('account replacement clears private state and late responses cannot repopulate it', async () => {
  const f = fixture(); f.store.start(); await f.store.refresh(); await f.store.load(thread);
  f.store.draft(thread, { text: 'Private draft' });
  const original = f.bridge.request; let release!: () => void;
  f.bridge.request = (async (method: string, input: unknown) => {
    if (method === 'chatMessages') await new Promise<void>(resolve => { release = resolve; });
    return original(method as never, input as never);
  }) as DesktopBridge['request'];
  const late = f.store.load(thread); await settled();
  f.emit({ type: 'connection', connection: { auth: 'signed-in', account: { id: bob, name: 'Bob', email: 'bob@example.test' }, connected: true, presence: null } });
  release(); await late; assert.deepEqual(f.store.getSnapshot().drafts, {}); assert.deepEqual(f.store.getSnapshot().threads, {});
});
test('message reconciliation preserves history, updates revisions and deduplicates', () => {
  const first = message('Old'), second = message('New');
  assert.deepEqual(mergeMessages([first, second], [{ ...second, content: 'Updated' }]).map(row => row.content), ['Old', 'Updated']);
});

test('an event during a list fetch queues a fresh list before resolving', async () => {
  const f = fixture(); const original = f.bridge.request; let release!: () => void, lists = 0;
  f.bridge.request = (async (method: string, input: unknown) => {
    const result = await original(method as never, input as never);
    if (method === 'chatList' && ++lists === 1) await new Promise<void>(resolve => { release = resolve; });
    return result;
  }) as DesktopBridge['request'];
  f.store.start(); await settled();
  const pending = f.store.refresh(); release(); await pending;
  assert.equal(lists, 2); f.store.dispose();
});

test('group rejoin drops prior history and reloads through the new membership', async () => {
  const f = fixture();
  f.group(1);
  f.store.start();
  await f.store.refresh();
  await f.store.load(thread);
  f.store.draft(thread, { text: 'Before rejoining', reply: f.rows[0] }, 1);
  assert.equal(f.store.getSnapshot().drafts[thread].joinedVersion, 1);
  assert.equal(f.store.getSnapshot().threads[thread].messages.length, 1);
  f.group(2);
  f.rows.splice(0, f.rows.length, message('After rejoining'));
  f.emit({ type: 'chat', accountId: alice, event: { type: 'group_changed', conversationId: thread } });
  await settled();
  assert.deepEqual(f.store.getSnapshot().threads[thread].messages.map(row => row.content), ['After rejoining']);
  assert.equal(f.store.getSnapshot().drafts[thread], undefined);
  f.store.dispose();
});

for (const [label, version] of [['same', 1], ['missing', null], ['changed', 2]] as const) {
  test(`restart validates a group draft, quote and retry against ${label} membership`, async () => {
    const f = fixture();
    f.group(1);
    await f.store.refresh();
    await f.store.load(thread);
    const reply = f.rows[0];
    f.store.draft(thread, { text: 'Queued group reply', reply }, 1);
    f.lose(); await f.store.send(thread, 1);
    const pending = f.store.getSnapshot().outgoing[0];
    assert.equal(pending.joinedVersion, 1);
    f.store.draft(thread, { text: 'Draft group reply', reply }, 1);
    f.store.draft(other, { text: 'Direct draft' });
    f.store.dispose();

    f.group(version);
    const restored = new ChatStateStore(alice, f.bridge, f.disk);
    assert.deepEqual(restored.getSnapshot().drafts, {});
    assert.deepEqual(restored.getSnapshot().outgoing, []);
    if (version === 1) {
      await restored.refresh();
      assert.equal(restored.getSnapshot().drafts[thread].reply?.content, reply.content);
      assert.equal(restored.getSnapshot().outgoing[0].id, pending.id);
    }
    await restored.retry(pending.id);
    const sends = f.calls.filter(call => call.method === 'chatSend');
    assert.equal(sends.length, version === 1 ? 2 : 1);
    assert.ok(sends.every(call => call.input.id === pending.id && call.input.joinedVersion === 1));
    assert.deepEqual(restored.getSnapshot().outgoing, []);
    assert.equal(restored.getSnapshot().drafts[other].text, 'Direct draft');
    if (version !== 1) {
      assert.equal(restored.getSnapshot().drafts[thread], undefined);
      const saved = f.disk.getItem(`chat-drafts:${alice}`)!;
      assert.doesNotMatch(saved, /Draft group reply|Queued group reply/);
    }
    restored.dispose();
  });
}

test('a failed initial list keeps legacy drafts private until the next successful refresh', async () => {
  const f = fixture();
  f.group(1);
  const original = f.bridge.request;
  f.bridge.request = (async (method: string, input: unknown) => {
    if (method === 'chatList') throw Error('Offline');
    return original(method as never, input as never);
  }) as DesktopBridge['request'];
  const diskKey = `chat-drafts:${alice}`;
  const id = uuidv7();
  const saved = JSON.stringify({ drafts: { [thread]: { text: 'Legacy group', reply: f.rows[0] }, [other]: { text: 'Legacy direct' } },
    outgoing: [{ id, conversationId: thread, content: 'Legacy retry', group: true, sending: false }] });
  f.disk.setItem(diskKey, saved);
  const restored = new ChatStateStore(alice, f.bridge, f.disk);
  await restored.refresh();
  assert.equal(f.disk.getItem(diskKey), saved);
  assert.deepEqual(restored.getSnapshot().drafts, {});
  f.bridge.request = original;
  await restored.retry(id);
  await restored.refresh();
  assert.equal(restored.getSnapshot().drafts[other].text, 'Legacy direct');
  assert.equal(restored.getSnapshot().drafts[thread], undefined);
  assert.deepEqual(restored.getSnapshot().outgoing, []);
  assert.equal(f.calls.some(call => call.method === 'chatSend'), false);
});

test('a group send stays retryable when membership cannot be checked offline', async () => {
  const f = fixture();
  f.group(1); await f.store.refresh(); await f.store.load(thread);
  const original = f.bridge.request;
  f.bridge.request = (async (method: string, input: unknown) => {
    if (method === 'chatList') throw Error('Offline');
    return original(method as never, input as never);
  }) as DesktopBridge['request'];
  f.store.draft(thread, { text: 'Send after reconnect' }, 1);
  await f.store.send(thread, 1);
  const pending = f.store.getSnapshot().outgoing[0];
  assert.equal(pending.error, 'Offline');
  assert.equal(f.calls.some(call => call.method === 'chatSend'), false);

  f.bridge.request = original;
  await f.store.retry(pending.id);
  assert.equal(f.calls.find(call => call.method === 'chatSend')?.input.id, pending.id);
  assert.deepEqual(f.store.getSnapshot().outgoing, []);
});

test('a late quote and send acknowledgement cannot repopulate group content after rejoining', async () => {
  const f = fixture();
  f.group(1);
  await f.store.refresh(); await f.store.load(thread);
  const original = f.bridge.request;
  const reply = f.rows[0];
  let release!: () => void, started!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const sending = new Promise<void>(resolve => { started = resolve; });
  f.bridge.request = (async (method: string, input: unknown) => {
    const response = await original(method as never, input as never);
    if (method === 'chatSend') { started(); await hold; }
    if (method === 'chatMessages' && (input as { at?: string }).at) await hold;
    return response;
  }) as DesktopBridge['request'];
  const reference = assert.rejects(f.store.reference(thread, reply.id, 1), /no longer available/);
  f.store.draft(thread, { text: 'Old outgoing text', reply }, 1);
  const send = f.store.send(thread, 1);
  await sending;
  f.group(2); await f.store.refresh();
  f.store.draft(thread, { text: 'Late reply', reply }, 1);
  release(); await Promise.all([reference, send]);
  assert.equal(f.store.getSnapshot().threads[thread], undefined);
  assert.equal(f.store.getSnapshot().drafts[thread], undefined);
  assert.deepEqual(f.store.getSnapshot().outgoing, []);
});
