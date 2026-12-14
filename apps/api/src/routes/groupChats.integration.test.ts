import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { serve, type ServerType } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono } from 'hono';
import { WebSocket } from 'ws';
import { uuidv7 } from 'uuidv7';
import { apiKeys, users } from '@lucidity/db';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';

const DANA = { id: '01900000-0000-7000-8000-0000000000a4', name: 'Dana', handle: 'dana',
  email: 'dana@harness.test', key: 'luc_harness_dana_0000000' };

describe('human group chat membership and history', { skip: !hasDb }, () => {
  let db: (typeof import('../lib/db.js'))['db'];
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, carol: ReturnType<typeof as>, dana: ReturnType<typeof as>;
  async function connect(handle: string, accept: ReturnType<typeof as>) {
    const request = await alice('POST', '/api/connections', { handle });
    assert.equal((await accept('POST', `/api/connections/${request.body.id}/accept`)).status, 200);
  }

  before(async () => {
    setTestEnv();
    db = (await import('../lib/db.js')).db;
    const { app } = (await import('../app.js')).createApp();
    alice = as(app, ALICE); bob = as(app, BOB); carol = as(app, CAROL); dana = as(app, DANA);
  });

  beforeEach(async () => {
    await resetDatabase(db);
    await db.insert(users).values({ id: DANA.id, name: DANA.name, email: DANA.email, handle: DANA.handle });
    await db.insert(apiKeys).values({ id: uuidv7(), userId: DANA.id, keyHash: createHash('sha256').update(DANA.key).digest('hex'), keyPrefix: 'luc_harn' });
    await connect('bob', bob);
    await connect('carol', carol);
    await connect('dana', dana);
  });

  test('three people have a distinct thread and independent unread and Seen state', async () => {
    const dm = (await alice('POST', '/api/conversations', { handle: 'bob' })).body.id;
    assert.equal((await alice('POST', `/api/conversations/${dm}/messages`, { content: 'Private direct note' })).status, 201);
    const group = { id: uuidv7(), title: 'Weekend plans', memberIds: [BOB.id, CAROL.id] };
    assert.equal((await alice('POST', '/api/conversations/groups', group)).status, 201);
    assert.equal((await alice('POST', '/api/conversations/groups', group)).status, 200);
    const url = `/api/conversations/${group.id}`;
    assert.notEqual(group.id, dm);
    assert.deepEqual((await bob('GET', '/api/conversations')).body.map((row: { id: string }) => row.id), [dm]);
    assert.equal((await alice('POST', `/api/conversations/${dm}/members`, { memberIds: [CAROL.id] })).status, 404);
    assert.equal((await carol('GET', `/api/conversations/${dm}/messages`)).status, 404);
    assert.equal((await dana('GET', `${url}/messages`)).status, 404);
    assert.equal((await dana('POST', `${url}/members`, { memberIds: [BOB.id] })).status, 404);
    assert.equal((await dana('POST', `${url}/messages`, { content: 'An outsider' })).status, 404);
    assert.equal((await alice('POST', `${url}/messages`, { content: '@lucid hello', invokeLucid: true })).status, 400);
    const sent = await alice('POST', `${url}/messages`, { content: 'Meet at ten?' });
    assert.equal(sent.status, 201);
    const readers = () => alice('GET', `${url}/receipts`).then(result => result.body);
    const unread = async (viewer: ReturnType<typeof as>) =>
      (await viewer('GET', '/api/conversations?groups=true')).body.find((row: { id: string }) => row.id === group.id);
    assert.equal((await unread(bob)).members.length, 3);
    assert.equal((await unread(carol)).unreadCount, 1);
    assert.equal((await bob('POST', `${url}/read`, { upTo: sent.body.id })).status, 404);
    assert.deepEqual((await bob('POST', `${url}/read-visible`, { messageIds: [sent.body.id] })).body, { read: 1 });
    assert.equal((await readers()).filter((r: { readAt: string | null }) => r.readAt).length, 1);
    assert.equal((await unread(bob)).unreadCount, 0);
    assert.equal((await unread(carol)).unreadCount, 1);
    assert.deepEqual((await carol('POST', `${url}/read-visible`, { messageIds: [sent.body.id] })).body, { read: 1 });
    assert.deepEqual((await readers()).filter((r: { readAt: string | null }) => r.readAt)
      .map((r: { recipientName: string }) => r.recipientName).sort(), ['Bob', 'Carol']);
    assert.equal((await carol('GET', `${url}/messages`)).body[0].authorName, 'Alice');
  });

  test('joining and rejoining never reveal previous messages, receipts or reply targets', async () => {
    const id = uuidv7(), url = `/api/conversations/${id}`;
    await alice('POST', '/api/conversations/groups', { id, title: 'Planning', memberIds: [BOB.id, CAROL.id] });
    const old = (await alice('POST', `${url}/messages`, { content: 'Before Dana joined' })).body;
    assert.equal((await alice('POST', `${url}/members`, { memberIds: [DANA.id] })).body.added, 1);
    assert.equal((await alice('POST', `${url}/members`, { memberIds: [DANA.id] })).body.added, 0);
    assert.deepEqual((await dana('GET', `${url}/messages?at=${old.id}`)).body, []);
    assert.equal((await dana('GET', '/api/conversations?groups=true')).body[0].lastMessage, null);
    assert.equal((await dana('POST', `${url}/messages`, { content: 'Reply', replyToId: old.id })).status, 404);
    assert.equal((await dana('POST', '/api/messaging-safety/reports', { id: uuidv7(), messageId: old.id, reason: 'spam' })).status, 404);
    const first = (await dana('POST', `${url}/messages`, { id: uuidv7(), content: 'While a member' })).body;
    assert.equal((await dana('DELETE', `${url}/members/me`)).status, 204);
    const later = (await alice('POST', `${url}/messages`, { content: 'After Dana left' })).body;
    assert.equal((await dana('GET', `${url}/messages`)).status, 404);
    assert.equal((await dana('GET', `${url}/receipts`)).status, 404);
    assert.equal((await dana('POST', `${url}/read-visible`, { messageIds: [later.id] })).status, 404);
    assert.deepEqual((await dana('GET', '/api/conversations?groups=true')).body, []);
    await alice('POST', `${url}/members`, { memberIds: [DANA.id] });
    assert.deepEqual((await dana('GET', `${url}/messages`)).body, []);
    assert.deepEqual((await dana('GET', `${url}/receipts`)).body, []);
    assert.equal((await dana('POST', `${url}/messages`, { id: first.id, content: 'While a member' })).status, 409);
    const queued = { id: uuidv7(), content: 'Queued during the previous membership' };
    assert.equal((await dana('POST', `${url}/messages`, { ...queued, joinedVersion: 2 })).status, 409);
    assert.deepEqual((await dana('GET', `${url}/messages`)).body, []);
    assert.equal((await dana('POST', `${url}/messages`, { id: uuidv7(), content: 'New membership', joinedVersion: 3 })).status, 201);
    const backdatedId = '01900000-0000-7000-8000-000000000000';
    assert.equal((await alice('POST', `${url}/messages`, { id: backdatedId, content: 'After Dana rejoined' })).status, 201);
    assert.deepEqual((await dana('GET', `${url}/messages`)).body.map((row: { content: string }) => row.content),
      ['After Dana rejoined', 'New membership']);
  });

  test('blocks between invitees and after creation apply to group sends', async () => {
    await bob('PUT', `/api/messaging-safety/blocks/${CAROL.id}`);
    const id = uuidv7(), url = `/api/conversations/${id}`;
    const create = () => alice('POST', '/api/conversations/groups', { id, title: '', memberIds: [BOB.id, CAROL.id] });
    assert.equal((await create()).status, 403);
    await bob('DELETE', `/api/messaging-safety/blocks/${CAROL.id}`);
    assert.equal((await create()).status, 201);
    await bob('PUT', `/api/messaging-safety/blocks/${CAROL.id}`);
    assert.equal((await bob('POST', `${url}/messages`, { content: 'blocked' })).status, 403);
    assert.equal((await carol('POST', `${url}/messages`, { content: 'blocked' })).status, 403);
    assert.equal((await carol('DELETE', `${url}/members/me`)).status, 204);
    assert.equal((await bob('POST', `${url}/messages`, { content: 'Can talk now' })).status, 201);
  });

  test('room events reach current members, with REST recovery after reconnect', async t => {
    const room = new Hono();
    const { createRoomHandler } = await import('../room/index.js');
    const { upgradeWebSocket, injectWebSocket } = createNodeWebSocket({ app: room });
    room.get('/api/room', createRoomHandler(upgradeWebSocket, async c => {
      const id = c.req.query('account');
      return id ? { id } : null;
    }, { get: async () => null, observe: async () => { throw Error('Expected only phones'); } }));
    let server: ServerType;
    const port = await new Promise<number>(resolve => {
      server = serve({ fetch: room.fetch, hostname: '127.0.0.1', port: 0 }, info => resolve(info.port));
      injectWebSocket(server);
    });
    t.after(() => server.close());
    async function listen(account: string) {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/api/room?role=phone&account=${account}`);
      const changes: unknown[] = [];
      socket.on('message', wire => {
        const frame = JSON.parse(wire.toString());
        if (frame.type === 'group_changed') changes.push(frame);
      });
      t.after(() => socket.terminate());
      await once(socket, 'open');
      return { socket, changes };
    }
    async function waitForChange(changes: unknown[], count: number) {
      for (let attempt = 0; attempt < 100 && changes.length < count; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(changes.length, count);
    }
    const [bobRoom, carolRoom, danaRoom] = await Promise.all([listen(BOB.id), listen(CAROL.id), listen(DANA.id)]);
    const id = uuidv7(), url = `/api/conversations/${id}`;
    const change = { type: 'group_changed', conversationId: id };
    assert.equal((await alice('POST', '/api/conversations/groups', { id, title: 'Planning', memberIds: [BOB.id, CAROL.id] })).status, 201);
    await Promise.all([waitForChange(bobRoom.changes, 1), waitForChange(carolRoom.changes, 1)]);
    assert.equal((await bob('DELETE', `${url}/members/me`)).status, 204);
    await waitForChange(bobRoom.changes, 2);
    const carolClosed = once(carolRoom.socket, 'close');
    carolRoom.socket.close();
    await carolClosed;
    const sent = await alice('POST', `${url}/messages`, { content: 'For current members' });
    assert.equal(sent.status, 201);
    const reconnected = await listen(CAROL.id);
    assert.deepEqual((await carol('GET', `${url}/messages`)).body.map((row: { id: string }) => row.id), [sent.body.id]);
    assert.equal((await alice('POST', `${url}/messages`, { content: 'After reconnection' })).status, 201);
    await waitForChange(reconnected.changes, 1);
    assert.deepEqual(reconnected.changes, [change]);
    assert.deepEqual(bobRoom.changes, [change, change]);
    assert.deepEqual(danaRoom.changes, []);
  });
});
