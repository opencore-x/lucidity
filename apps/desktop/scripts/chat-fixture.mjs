import { uuidv7 } from 'uuidv7';
import { ChatService } from '../src/chatService.ts';

/** Synthetic social API. No real accounts, network requests or notifications. */
export function chatFixture(accountId, emit) {
  const me = { id: accountId, name: 'Alex Morgan', handle: 'alex', avatarUrl: null };
  const bob = { id: uuidv7(), name: 'Sam Rivera', handle: 'sam', avatarUrl: null };
  const carol = { id: uuidv7(), name: 'Taylor Chen', handle: 'taylor', avatarUrl: null };
  const dana = { id: uuidv7(), name: 'Jordan Lee', handle: 'jordan', avatarUrl: null };
  const avery = { id: uuidv7(), name: 'Avery Rhodes', handle: 'averyr', avatarUrl: null };
  const casey = { id: uuidv7(), name: 'Casey Morgan-Washington from Northstar Design and Research', handle: 'caseym', avatarUrl: null };
  const sharedProjects = [{ id: uuidv7(), name: 'Desktop workspace', color: null, access: 'edit' }];
  const organizations = [{ id: uuidv7(), name: 'Example Studio', handle: 'studio', avatarUrl: null, role: 'member' }];
  const people = [me, bob, carol, dana, avery, casey], thread = uuidv7(), second = uuidv7();
  let account = me, blocked = false, fail = false, invalidList = false, lost = false, privateReads = 0, shares = 0, reads = 0;
  let handleConflict = false, availabilityGate, releaseAvailability;
  let sendGate, releaseSend, privateGate, releasePrivate, shareLost = false;
  let personGate, releasePerson;
  const privateText = 'Private synthesis: keep Code, Tasks and Chat together, preserve drafts, and use a quiet split view.';
  const groups = new Map(), visibleReads = new Set();
  const calls = [], unread = new Map([[thread, 2], [second, 1]]), receipts = [];
  const make = (person, content, extra = {}) => ({ id: uuidv7(), conversationId: thread, senderUserId: person.id, senderKind: 'human', content,
    createdAt: new Date().toISOString(), authorHandle: person.handle, authorName: person.name, authorAvatarUrl: person.avatarUrl, ...extra });
  const history = Array.from({ length: 54 }, (_, index) => make(index % 2 ? me : bob, `Earlier design note ${index + 1}. Keep navigation simple and the details close to the work.`));
  const quoted = make(bob, 'Could you take a look at the desktop navigation before we wrap up?');
  history.push(quoted, make(me, 'Yes, I’ve got the split view ready. The conversation stays open when you return from Code.', { replyToId: quoted.id }),
    make(bob, 'That feels right. Let’s keep the profile and shared project context one click away.'));
  const request = make(me, '@lucid summarize our decisions');
  const invocation = { id: uuidv7(), source: { kind: 'message', conversationId: thread, messageId: request.id }, invokerId: me.id,
    status: 'completed', replyId: uuidv7(), hasPrivateReply: true, detail: 'Your private reply is ready.', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const followupId = uuidv7(), routingId = uuidv7();
  let followup = { id: followupId, invokerId: me.id, revision: 0, state: 'needs_details', kind: 'reminder', source: invocation.source, text: 'Review the navigation', condition: { kind: 'none' }, scheduledAt: null, timeZone: null, detail: 'Choose a time for your private follow-up.', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const followupDetails = () => ({ followup, references: [{ source: invocation.source, userId: bob.id, name: bob.name, handle: bob.handle, content: quoted.content }], deliveryEnabled: true });
  let routingConsent = false;
  const routing = { computerId: uuidv7(), revision: 0, state: 'needs_repository', candidates: [{ id: 'fixture/repo', name: 'Desktop workspace', metadataRevision: '0' }], runs: [] };
  const routingInvocation = { ...invocation, id: routingId, hasPrivateReply: false, status: 'running', routingState: 'needs_repository', detail: 'Choose a repository to continue.' };
  const followupMessage = make(me, '@lucid remind me to review this', { lucidInvocation: { ...invocation, id: followupId, hasPrivateReply: false, hasFollowup: true, detail: followup.detail } });
  const waitingMessage = make(me, '@lucid draft a short update', { lucidInvocation: { ...invocation, id: uuidv7(), hasPrivateReply: false, status: 'queued', detail: 'Waiting for your computer to connect.' } });
  const routingMessage = make(me, '@lucid update the navigation', { lucidInvocation: routingInvocation });
  history.push(followupMessage, routingMessage, waitingMessage);
  request.lucidInvocation = invocation; history.push(request, make(carol, 'The preview is ready when you are.', { conversationId: second }));
  const connections = [bob, carol].map(user => ({ id: uuidv7(), status: 'accepted', direction: 'outgoing', createdAt: new Date().toISOString(), user }));
  connections.push({ id: uuidv7(), status: 'pending', direction: 'incoming', createdAt: new Date().toISOString(), user: dana });
  const events = event => emit({ type: 'chat', accountId: account.id, event });
  const service = new ChatService({ apiUrl: 'https://fixture.invalid', session: () => account && ({ accountId: account.id, credential: `${account.id}-fixture` }), fetch: async (url, init) => {
    const u = new URL(url), path = u.pathname, method = init.method, body = init.body ? JSON.parse(init.body) : {};
    calls.push({ path, method, body });
    if (fail) return Response.json({ error: 'Fixture connection interrupted.' }, { status: 503 });
    if (path === '/api/users/handle-available') {
      const handle = new URL(url).searchParams.get('handle');
      if (handle === 'slowname' && availabilityGate) await availabilityGate;
      return Response.json({ handle, available: handle !== 'taken' });
    }
    if (path === '/api/users/me/handle') {
      if (handleConflict) return Response.json({ error: 'That handle was just taken. Choose another.' }, { status: 409 });
      account.handle = body.handle;
      return Response.json(account);
    }
    if (path === '/api/users/me') return Response.json(account);
    if (path === '/api/conversations') {
      if (method === 'POST') return Response.json({ id: body.handle === bob.handle ? thread : second, otherUser: people.find(person => person.handle === body.handle), existing: true });
      if (invalidList) return Response.json([{ id: thread }]);
      const directs = [thread, second].map((id, index) => ({ id, otherUser: index ? carol : account.id === me.id ? bob : me,
        unreadCount: unread.get(id) ?? 0, lastMessage: history.filter(row => row.conversationId === id).at(-1) ?? null }));
      const memberGroups = [...groups.values()].filter(group => group.members.some(person => person.id === account.id))
        .map(group => ({ ...group, unreadCount: unread.get(group.id) ?? 0,
          lastMessage: history.filter(row => row.conversationId === group.id).at(-1) ?? null }));
      return Response.json([...memberGroups, ...directs]);
    }
    if (path === '/api/conversations/groups' && method === 'POST') {
      const members = [account, ...people.filter(person => body.memberIds.includes(person.id))];
      groups.set(body.id, { id: body.id, title: body.title || 'New group', kind: 'group', members, joinedVersion: 1, canMessage: true });
      events({ type: 'group_changed', conversationId: body.id });
      return Response.json({ id: body.id }, { status: 201 });
    }
    if (path.startsWith('/api/conversations/')) {
      const id = path.split('/')[3];
      const group = groups.get(id);
      if (group && !group.members.some(person => person.id === account.id))
        return Response.json({ error: 'Conversation not found' }, { status: 404 });
      if (path.endsWith('/members') && group) {
        group.members.push(...people.filter(person => body.memberIds.includes(person.id)));
        events({ type: 'group_changed', conversationId: id });
        return Response.json({ added: body.memberIds.length });
      }
      if (path.endsWith('/members/me') && group) {
        group.members = group.members.filter(person => person.id !== account.id);
        events({ type: 'group_changed', conversationId: id });
        return new Response(null, { status: 204 });
      }
      if (path.endsWith('/messages')) {
        if (method === 'POST') {
          if (sendGate) await sendGate;
          if (blocked) return Response.json({ error: 'Messaging is unavailable for this conversation.' }, { status: 403 });
          let row = history.find(row => row.id === body.id);
          if (!row) {
            row = make(account, body.content, { id: body.id, conversationId: id, replyToId: body.replyToId });
            history.push(row);
            if (group) for (const person of group.members) {
              if (person.id !== account.id) receipts.push({ messageId: row.id, userId: person.id, recipientName: person.name, deliveredAt: null, readAt: null });
            }
          }
          if (lost) { lost = false; throw Error('Response lost. The message may have arrived.'); }
          // POST returns the stored row; only GET /messages joins the author.
          const { authorName, authorHandle, authorAvatarUrl, ...saved } = row;
          return Response.json(saved);
        }
        let messages = history.filter(row => row.conversationId === id);
        if (u.searchParams.has('at')) messages = messages.filter(row => row.id === u.searchParams.get('at'));
        if (u.searchParams.has('before')) messages = messages.filter(row => row.id < u.searchParams.get('before'));
        return Response.json(messages.slice(-50).map(row => account.id === me.id ? row : { ...row, lucidInvocation: undefined }));
      }
      if (path.endsWith('/read-visible')) {
        reads++;
        for (const messageId of body.messageIds) {
          if (!visibleReads.has(messageId)) unread.set(id, Math.max(0, (unread.get(id) ?? 0) - 1));
          visibleReads.add(messageId);
        }
        return Response.json({ read: body.messageIds.length });
      }
      if (path.endsWith('/receipts')) return Response.json(receipts);
      if (path.endsWith('/typing')) return Response.json({ notified: 1 });
    }
    if (path === '/api/connections') {
      if (method === 'POST') { const row = { id: uuidv7(), status: 'pending', direction: 'outgoing', createdAt: new Date().toISOString(), user: people.find(person => person.handle === body.handle) }; connections.push(row); return Response.json(row); }
      return Response.json(connections.filter(row => row.status === 'accepted'));
    }
    if (path === '/api/connections/pending' || path === '/api/connections/outgoing') return Response.json(connections.filter(row => row.status === 'pending' && row.direction === (path.endsWith('pending') ? 'incoming' : 'outgoing')));
    if (path.startsWith('/api/connections/')) {
      const index = connections.findIndex(row => row.id === path.split('/')[3]);
      if (path.endsWith('/accept')) { connections[index].status = 'accepted'; return Response.json(connections[index]); }
      connections.splice(index, 1); return new Response(null, { status: 204 });
    }
    if (path.startsWith('/api/users/by-handle/')) {
      if (path.endsWith('/shared-projects')) return Response.json(sharedProjects);
      if (path.endsWith('/organizations')) return Response.json(organizations);
      const person = people.find(person => person.handle === path.split('/')[4]);
      if (person === avery && personGate) await personGate;
      return person ? Response.json({ ...person, bio: 'Building thoughtful tools with a small team.' }) : Response.json({ error: 'Person not found.' }, { status: 404 });
    }
    if (path === '/api/messaging-safety/blocks') return Response.json(blocked ? [{ userId: bob.id, name: bob.name, handle: bob.handle }] : []);
    if (path.startsWith('/api/messaging-safety/users/')) return Response.json({ blockedByMe: blocked, canMessage: !blocked && connections.some(row => row.user.id === (path.split('/').at(-1) === me.id && account.id === bob.id ? bob.id : path.split('/').at(-1)) && row.status === 'accepted') });
    if (path.startsWith('/api/messaging-safety/blocks/')) { blocked = method === 'PUT'; if (blocked) { const index = connections.findIndex(row => row.user.id === bob.id); if (index >= 0) connections.splice(index, 1); } return method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ blockedByMe: true, canMessage: false }); }
    if (path.includes('/reports') || path.includes('/content-reports')) return Response.json({ id: body.id, status: 'open' });
    if (path === `/api/lucid/followups/${followupId}`) {
      if (method === 'PUT') followup = { ...followup, ...body, revision: followup.revision + 1, state: 'scheduled', scheduledAt: `${body.localDate}T${body.localTime}:00Z` };
      if (method === 'POST') followup = { ...followup, revision: followup.revision + 1, state: body.action === 'cancel' ? 'cancelled' : 'resolved' };
      return Response.json(followupDetails());
    }
    if (path === '/api/repository-routing/consent') { if (method === 'POST') routingConsent = body.granted; return Response.json({ granted: routingConsent }); }
    if (path === `/api/repository-routing/${routingId}`) return Response.json({ invocation: routingInvocation, routing, learning: { scopes: [], associations: [] } });
    if (path === `/api/repository-routing/${routingId}/change`) { routing.revision++; routing.state = 'choosing'; return Response.json({ routing }); }
    if (path === '/api/lucid/identity') return Response.json({ available: true });
    if (path.startsWith('/api/lucid/invocations/')) {
      if (account.id !== me.id) return Response.json({ error: 'Not found' }, { status: 404 });
      const current = history.find(row => row.lucidInvocation?.id === path.split('/').at(-1))?.lucidInvocation;
      if (!current) return Response.json({ error: 'Not found' }, { status: 404 });
      if (method === 'POST' && body.action === 'share') {
        if (!current.sharedReplyId) {
          shares++; const shared = make(me, body.content, { senderKind: 'agent', replyToId: current.source.messageId });
          Object.assign(current, { sharedReplyId: shared.id, hasPrivateReply: true }); shared.lucidInvocation = current; history.push(shared);
        }
        if (shareLost) { shareLost = false; throw Error('Sharing response lost. Try again.'); }
      } else { privateReads++; if (privateGate) await privateGate; }
      return Response.json({ invocation: current, response: privateText });
    }
    throw Error(`Unexpected social fixture ${method} ${path}`);
  } });
  return { service, sharedProjects, organizations, me, bob, carol, dana, avery, casey, thread, second, quoted, invocation, followupId, routingId, history, calls, connections, privateText, waitingMessage,
    holdPerson() { personGate = new Promise(resolve => { releasePerson = resolve; }); },
    releasePerson() { releasePerson?.(); personGate = undefined; },
    visibleReads, groups, get reads() { return reads; }, get privateReads() { return privateReads; }, get shares() { return shares; },
    holdSend() { sendGate = new Promise(resolve => { releaseSend = resolve; }); },
    releaseSend() { releaseSend?.(); sendGate = undefined; },
    holdPrivate() { privateGate = new Promise(resolve => { releasePrivate = resolve; }); },
    releasePrivate() { releasePrivate?.(); privateGate = undefined; },
    loseShare() { shareLost = true; },
    updateInvocation(message, changes) {
      Object.assign(message.lucidInvocation, changes);
      events({ type: 'message', conversationId: thread, message });
    },
    privateIncoming() {
      const row = make(me, '@lucid another private question');
      row.lucidInvocation = { ...invocation, id: uuidv7(), sharedReplyId: undefined, source: { kind: 'message', conversationId: thread, messageId: row.id } };
      history.push(row); events({ type: 'message', conversationId: thread, message: row });
      return row;
    },
    setHandle(handle) { account.handle = handle; },
    handleConflict(value) { handleConflict = value; },
    holdAvailability() { availabilityGate = new Promise(resolve => { releaseAvailability = resolve; }); },
    releaseAvailability() { releaseAvailability?.(); availabilityGate = undefined; },
    lose() { lost = true; }, fail(value) { fail = value; }, invalidList(value) { invalidList = value; }, switchAccount() { account = bob; },
    incoming(content) { const row = make(bob, content); history.push(row); unread.set(thread, (unread.get(thread) ?? 0) + 1); events({ type: 'message', conversationId: thread, message: row }); return row; },
    typing() { events({ type: 'typing', conversationId: thread, userId: bob.id, handle: bob.handle }); },
    groupIncoming(id, person, content) {
      const row = make(person, content, { conversationId: id });
      history.push(row); unread.set(id, (unread.get(id) ?? 0) + 1);
      events({ type: 'group_changed', conversationId: id }); return row;
    },
    groupSeen(id, messageId, person) {
      const receipt = receipts.find(row => row.messageId === messageId && row.userId === person.id);
      Object.assign(receipt, { readAt: new Date().toISOString(), deliveredAt: new Date().toISOString() });
      events({ type: 'group_changed', conversationId: id });
    },
    read(messageId) { receipts.push({ messageId, userId: bob.id, deliveredAt: new Date().toISOString(), readAt: new Date().toISOString() }); events({ type: 'read', conversationId: thread, byUserId: bob.id, messageIds: [messageId], at: new Date().toISOString() }); },
  };
}
