import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { ChatService, ChatEventSchema } from './chatService.js';

const alice = uuidv7(), bob = uuidv7(), conversationId = uuidv7();
const message = (id: string, content = 'Hello') => ({ id, conversationId, senderUserId: alice, senderKind: 'human', content,
  createdAt: new Date().toISOString(), authorName: 'Alice', authorHandle: 'alice', authorAvatarUrl: null });

test('handle lookup distinguishes a missing person from a failed request', async () => {
  let status = 404;
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: alice, credential: 'fixture-only' }),
    fetch: async url => {
      assert.equal(new URL(String(url)).pathname, '/api/users/by-handle/bob');
      return Response.json(status === 200 ? { id: bob, name: 'Bob', handle: 'bob', avatarUrl: null, bio: null } : { error: 'Lookup unavailable.' }, { status });
    } });
  assert.equal(await service.call('chatFindPerson', { handle: '@Bob' }), null);
  await assert.rejects(service.call('chatProfile', { handle: 'bob' }), /Lookup unavailable/);
  status = 503;
  await assert.rejects(service.call('chatFindPerson', { handle: 'bob' }), /Lookup unavailable/);
  status = 200;
  assert.equal((await service.call('chatFindPerson', { handle: 'bob' }) as { id: string }).id, bob);
});

test('send acknowledgements accept the API message projection without joined author fields', async () => {
  const draft = { conversationId, id: uuidv7(), content: 'Hello' };
  const { authorName, authorHandle, authorAvatarUrl, ...saved } = message(draft.id);
  let calls = 0;
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: alice, credential: 'fixture-only' }),
    fetch: async () => { calls++; return Response.json(saved, { status: calls === 1 ? 201 : 200 }); } });
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.deepEqual(await service.call('chatSend', draft), { ...saved, createdAt: new Date(saved.createdAt) });
  }
  // The thread endpoint still requires resolved authors.
  await assert.rejects(service.call('chatMessages', { id: conversationId }), /unexpected response/);
});

test('conversation lists accept the API response without a conversation creation time', async () => {
  const createdAt = '2026-11-19T12:00:00.000Z';
  const otherUser = { id: bob, handle: 'bob', name: 'Bob', avatarUrl: null };
  const rows = [
    { id: conversationId, otherUser, unreadCount: 2,
      lastMessage: { content: 'Hello', senderUserId: bob, senderKind: 'human', createdAt } },
    { id: uuidv7(), otherUser, unreadCount: 0, lastMessage: null },
    { id: uuidv7(), otherUser, unreadCount: 0, lastMessage: null, createdAt },
  ];
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: alice, credential: 'fixture-only' }),
    fetch: async url => { assert.equal(new URL(String(url)).pathname, '/api/conversations'); return Response.json(rows); } });
  const result = await service.call('chatList', undefined);
  assert.deepEqual(result, rows.map(row => ({ ...row,
    ...(row.createdAt ? { createdAt: new Date(row.createdAt) } : {}),
    lastMessage: row.lastMessage ? { ...row.lastMessage, createdAt: new Date(createdAt) } : null,
  })));
});

test('invalid Chat responses fail with readable errors while message dates stay required', async () => {
  const summary = { id: conversationId, otherUser: { id: bob, handle: 'bob', name: 'Bob', avatarUrl: null }, unreadCount: 0, lastMessage: null };
  const cases = [
    { method: 'chatList', input: undefined, response: [{ ...summary, createdAt: 'invalid' }] },
    { method: 'chatList', input: undefined, response: [{ ...summary, lastMessage: { content: 'Hello', senderUserId: bob, senderKind: 'human' } }] },
    { method: 'chatMessages', input: { id: conversationId }, response: [{ ...message(uuidv7()), createdAt: 'invalid' }] },
    { method: 'chatProfile', input: { handle: 'bob', id: bob }, response: { id: bob, handle: 'bob' } },
    { method: 'chatSend', input: { conversationId, id: uuidv7(), content: '@lucid hello' }, response: {} },
  ];
  for (const { method, input, response } of cases) {
    const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: alice, credential: 'fixture-only' }),
      fetch: async () => Response.json(response) });
    await assert.rejects(service.call(method, input), { message: 'Chat received an unexpected response. Try again.' }, method);
  }
});

test('lost send response retries the same ID and payload, without a second message', async () => {
  const saved = new Map(); const payloads: unknown[] = []; let lose = true;
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: alice, credential: 'alice-only' }),
    fetch: async (_url, init) => {
      assert.equal((init!.headers as Record<string, string>).Authorization, 'Bearer alice-only');
      assert.equal(init!.redirect, 'error');
      const body = JSON.parse(String(init!.body)); payloads.push(body);
      if (!saved.has(body.id)) saved.set(body.id, message(body.id, body.content));
      if (lose) { lose = false; throw Error('Response lost'); }
      return Response.json(saved.get(body.id));
    } });
  const draft = { conversationId, id: uuidv7(), content: 'Hello', replyToId: uuidv7() };
  await assert.rejects(service.call('chatSend', draft), /Response lost/);
  await service.call('chatSend', draft);
  assert.equal(saved.size, 1); assert.deepEqual(payloads[0], payloads[1]);
});

test('sign-out and account switches reject old responses and prevent additional requests', async () => {
  let session: { accountId: string; credential: string } | undefined = { accountId: alice, credential: 'alice-only' };
  let release!: () => void; let calls = 0;
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => session, fetch: async () => {
    calls++; await new Promise<void>(resolve => { release = resolve; }); return Response.json([]);
  } });
  const pending = service.call('chatList', undefined);
  session = { accountId: bob, credential: 'bob-only' }; release();
  await assert.rejects(pending, /account changed/);
  session = undefined;
  await assert.rejects(service.call('chatList', undefined), /Sign in/); assert.equal(calls, 1);
});

test('Lucid is capability gated and only an explicit mention invokes it', async () => {
  const paths: string[] = []; let available = false; let sent: any;
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: alice, credential: 'fixture-only' }), fetch: async (url, init) => {
    paths.push(new URL(String(url)).pathname);
    if (paths.at(-1) === '/api/lucid/identity') return Response.json({ available });
    sent = JSON.parse(String(init!.body)); return Response.json(message(sent.id, sent.content));
  } });
  const draft = { conversationId, id: uuidv7(), content: '@lucid summarize this' };
  await assert.rejects(service.call('chatSend', draft), /not been sent/); assert.equal(paths.length, 1);
  available = true; await service.call('chatSend', draft); assert.equal(sent.invokeLucid, true);
  await service.call('chatSend', { ...draft, content: '> @lucid example' }); assert.equal(sent.invokeLucid, false);
});

test('validates IPC, rejects changed handles and preserves server safety denials', async () => {
  let calls = 0;
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: alice, credential: 'fixture-only' }), fetch: async (url) => {
    calls++;
    if (String(url).includes('by-handle')) return Response.json({ id: bob, name: 'Bob', handle: 'alice', avatarUrl: null, bio: null });
    return Response.json({ error: 'Messaging is unavailable.' }, { status: 403 });
  } });
  await assert.rejects(service.call('chatMessages', { id: '../secrets' }));
  await assert.rejects(service.call('chatSend', { conversationId, id: uuidv7(), content: 'Hello', invokeLucid: true }));
  await assert.rejects(service.call('arbitraryFetch', {})); assert.equal(calls, 0);
  await assert.rejects(service.call('chatProfile', { id: alice, handle: 'alice' }), /someone else/);
  await assert.rejects(service.call('chatSend', { conversationId, id: uuidv7(), content: 'Hello' }), /Messaging is unavailable/);
});

test('private reply uses requester authenticated endpoint; only explicit share posts to it', async () => {
  const calls: any[] = []; const invocationId = uuidv7();
  const invocation = { id: invocationId, source: { kind: 'message', conversationId, messageId: uuidv7() }, invokerId: alice,
    status: 'completed', replyId: uuidv7(), hasPrivateReply: true, detail: 'Your private reply is ready.', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: alice, credential: 'alice-only' }), fetch: async (url, init) => {
    calls.push({ path: new URL(String(url)).pathname, method: init!.method, body: init!.body });
    return Response.json({ invocation, response: 'Private answer' });
  } });
  assert.equal((await service.call('chatPrivateReply', { id: invocationId }) as any).response, 'Private answer');
  assert.deepEqual(calls[0], { path: `/api/lucid/invocations/${invocationId}`, method: 'GET', body: undefined });
  await service.call('chatShareReply', { id: invocationId, content: 'Edited public answer' });
  assert.deepEqual(JSON.parse(calls[1].body), { action: 'share', content: 'Edited public answer' });
});

test('accepts only well-formed chat frames', () => {
  assert.equal(ChatEventSchema.safeParse({ type: 'message', conversationId, message: message(uuidv7()) }).success, true);
  assert.equal(ChatEventSchema.safeParse({ type: 'typing', conversationId, userId: bob, handle: 'bob' }).success, true);
  assert.equal(ChatEventSchema.safeParse({ type: 'read', conversationId, byUserId: bob, messageIds: [uuidv7()], at: new Date().toISOString() }).success, true);
  assert.equal(ChatEventSchema.safeParse({ type: 'message', conversationId, message: { content: 'broken' } }).success, false);
  assert.equal(ChatEventSchema.safeParse({ type: 'done', text: 'Code response' }).success, false);
});

test('private follow-up retries preserve command identity and routing consent names its disclosure', async () => {
  const calls: { path: string; body: any }[] = [], id = uuidv7(); let lose = true;
  const followup = { id, invokerId: alice, revision: 1, state: 'scheduled', kind: 'reminder',
    source: { kind: 'message', conversationId, messageId: uuidv7() }, text: 'Review', condition: { kind: 'none' },
    scheduledAt: '2026-12-01T09:30:00Z', timeZone: 'UTC', detail: 'Saved', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: alice, credential: 'alice-only' }), fetch: async (url, init) => {
    const path = new URL(String(url)).pathname, body = JSON.parse(String(init!.body)); calls.push({ path, body });
    if (path.endsWith('/consent')) return Response.json({ granted: body.granted });
    if (lose) { lose = false; throw Error('Lost response'); }
    return Response.json({ followup, references: [], deliveryEnabled: true });
  } });
  const changes = { commandId: uuidv7(), revision: 0, source: followup.source, kind: 'reminder', text: 'Review', condition: { kind: 'none' }, localDate: '2026-12-01', localTime: '09:30', timeZone: 'UTC' };
  await assert.rejects(service.call('chatSaveFollowup', { id, changes }), /Lost response/);
  await service.call('chatSaveFollowup', { id, changes }); assert.deepEqual(calls[0], calls[1]);
  await service.call('chatRoutingSetConsent', { granted: true });
  assert.deepEqual(calls.at(-1), { path: '/api/repository-routing/consent', body: { granted: true, version: '2026-10-24.1' } });
  await assert.rejects(service.call('chatRoutingChange', { id, commandId: uuidv7(), revision: -1 }));
  await assert.rejects(service.call('chatRoutingSetConsent', { granted: true, version: 'skip-disclosure' }));
});


test('handle setup uses authenticated existing routes and canonical input', async () => {
  const calls: { url: string; method?: string; body?: unknown }[] = [];
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: alice, credential: 'alice-only' }),
    fetch: async (url, init) => {
      assert.equal((init!.headers as Record<string, string>).Authorization, 'Bearer alice-only');
      calls.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return Response.json(init?.method === 'PATCH' ? { id: alice, handle: 'alice' } : { available: true, handle: 'alice' });
    } });
  assert.deepEqual(await service.call('chatHandleAvailable', { handle: '@Alice' }), { available: true, handle: 'alice' });
  assert.deepEqual(await service.call('chatClaimHandle', { handle: '@Alice' }), { id: alice, handle: 'alice' });
  assert.equal(calls[0].url, 'https://fixture.invalid/api/users/handle-available?handle=alice');
  assert.deepEqual(calls[1], { url: 'https://fixture.invalid/api/users/me/handle', method: 'PATCH', body: { handle: 'alice' } });
  await assert.rejects(service.call('chatClaimHandle', { handle: 'a' }));
  assert.equal(calls.length, 2);
});

test('handle conflicts remain actionable and a late claim cannot cross accounts', async () => {
  let accountId = alice;
  const conflict = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId, credential: accountId }),
    fetch: async () => Response.json({ error: 'That handle is taken' }, { status: 409 }) });
  await assert.rejects(conflict.call('chatClaimHandle', { handle: 'alice' }), /That handle is taken/);
  const late = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId, credential: accountId }),
    fetch: async () => { accountId = bob; return Response.json({ id: alice, handle: 'alice' }); } });
  await assert.rejects(late.call('chatClaimHandle', { handle: 'alice' }), /account changed/);
});
