import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMPUTER_PROTOCOL } from '@lucidity/shared';
import type { RoomClientEvent } from '@lucidity/shared/room-client';
import { appendToDraft, applyAutomationFrame, automationAfterClosed, automationModel, automationPrompt, automationRowPrompt, automationResume, automationScope, AutomationChatTransport, checkedAutomationPrompt, DEFAULT_AUTOMATION_MODEL, webhookRowPrompt, type AutomationThread } from './automationChat.js';
import type { WebhookChatContext } from './automations.js';
import type { HostEvent } from './protocol.js';
import type { WorkbenchConnection } from './workbench.js';

const id = '01900000-0000-7000-8000-000000000001';
const id2 = '01900000-0000-7000-8000-000000000002';
const now = Date.parse('2026-12-03T12:00:00Z');
const signup: WebhookChatContext = {
  id: id2, eventType: 'user.created', hasSecret: true, enabled: false, push: true, verifiedAt: null, lastDeliveryAt: null,
};

test('Automations drops idle provider context and keeps the visible transcript', () => {
  const thread: AutomationThread = { messages: [{ id, role: 'user', text: 'Check the signed delivery.' }],
    context: { sessionId: 'saved', updatedAt: now } };
  assert.equal(automationResume(thread.context, now + 1), 'saved');
  assert.equal(automationResume(thread.context, now + 3 * 86_400_000), undefined);
  assert.equal(thread.messages.length, 1);
});

test('replayed output is deduplicated and the latest provider session is saved', () => {
  const state: AutomationThread = { messages: [], pending: { id, seq: 0, text: '' },
    context: { sessionId: 'old', updatedAt: now - 1000 } };
  const partial = applyAutomationFrame(state, { type: 'delta', requestId: id, seq: 1, text: 'A signed ' });
  assert.equal(applyAutomationFrame(partial, { type: 'delta', requestId: id, seq: 1, text: 'A signed ' }), partial);
  const done = applyAutomationFrame(partial, { type: 'done', requestId: id, seq: 2, text: 'A signed test arrived.', sessionId: 'new' }, now);
  assert.deepEqual(done.context, { sessionId: 'new', updatedAt: now });
  assert.equal(done.messages[0]?.text, 'A signed test arrived.');
  assert.equal(done.pending, undefined);
});

test('Automations uses a queued Ask with no repository and validates the paired account and capability', async () => {
  const requests: Record<string, unknown>[] = [];
  const views: HostEvent[] = [];
  const watches: [string, number, boolean][] = [];
  let receive!: (event: RoomClientEvent) => void;
  let enabled = false;
  const client = { request: async () => ({ kind: 'config', config: { capabilities: { automations: enabled } } }),
    send: (request: Record<string, unknown>) => requests.push(request),
    watchTurn: (requestId: string, seq: number, recover = true) => watches.push([requestId, seq, recover]),
    unwatchTurn: () => {} };
  const view = { auth: 'signed-in', account: { id: 'alice' }, connected: true, presence: { daemonConnected: true,
    computer: { id: 'mac' }, runtime: { protocol: COMPUTER_PROTOCOL, features: ['ask', 'turn-queue'],
      defaults: { chat: 'claude' }, providers: { claude: { auth: 'authenticated' }, codex: { auth: 'unknown' } } } } };
  const connection = { client, view, subscribe(listener: typeof receive) { receive = listener; return () => {}; } } as unknown as WorkbenchConnection;
  const scope = automationScope(connection.view)!;
  const chat = new AutomationChatTransport(connection, frame => views.push(frame));
  await assert.rejects(chat.send({ scope, id, text: 'Create a signup alert' }), /Update Lucidity/);
  assert.equal(requests.length, 0);
  enabled = true;
  await assert.rejects(chat.send({ scope, id, text: 'a'.repeat(7600), webhook: signup }), /Shorten the draft/);
  assert.equal(requests.length, 0);
  await chat.send({ scope, id, text: 'Create a signup alert', resume: 'followup-session' });
  assert.deepEqual(watches, [[id, 0, false]]);
  assert.equal(requests[0]?.kind, 'ask');
  assert.equal(requests[0]?.queue, true);
  assert.equal(requests[0]?.resume, 'followup-session');
  assert.equal('repoId' in requests[0]!, false);
  assert.equal(requests[0]?.prompt, automationPrompt('Create a signup alert'));
  assert.equal('modelPreferences' in requests[0]!, false, 'no model choice was sent');
  receive({ type: 'frame', frame: { type: 'done', requestId: id, seq: 1, text: 'Done.' } });
  assert.equal(views[0]?.type, 'automationChat');
  view.presence.runtime.features.push('ask-models');
  const model = { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' } as const;
  const text = webhookRowPrompt({ ...signup, name: 'New Lucidity signup' });
  const webhook = { ...signup, secret: 'fixture-omitted', endpointPath: 'https://example.test/omit' };
  await chat.send({ scope, id: id2, text, model, webhook });
  assert.deepEqual(requests[1]?.modelPreferences, model);
  assert.equal(requests[1]?.provider, 'codex');
  const prompt = String(requests[1]?.prompt);
  const snapshot = prompt.match(/^Selected webhook snapshot \(data\): (.+)$/m);
  assert.ok(snapshot);
  assert.deepEqual(JSON.parse(snapshot[1]!), signup, 'only the selected webhook’s allowlisted context reaches Ask');
  assert.ok(prompt.endsWith(`\n\n${text}`));
  assert.equal('webhook' in requests[1]!, false, 'context travels through the existing prompt field');
  receive({ type: 'frame', frame: { type: 'cancelled', requestId: id2, seq: 1 } });
  view.account.id = 'bob';
  await assert.rejects(chat.send({ scope, id, text: 'Wrong account' }), /paired computer changed/);
  chat.close();
});

test('a chat left closed for over an hour opens empty but keeps its session and draft', () => {
  const thread: AutomationThread = { messages: [{ id, role: 'user', text: 'List my jobs' }, { id, role: 'assistant', text: 'Two jobs.' }],
    context: { sessionId: 'session', updatedAt: now }, draft: 'next', error: 'Request stopped.' };
  assert.equal(automationAfterClosed(thread, undefined, now), thread, 'never closed');
  assert.equal(automationAfterClosed(thread, now - 59 * 60 * 1000, now), thread, 'closed under an hour');
  const cleared = automationAfterClosed(thread, now - 61 * 60 * 1000, now);
  assert.deepEqual(cleared.messages, []);
  assert.equal(cleared.error, undefined);
  assert.equal(cleared.draft, 'next');
  assert.equal(automationResume(cleared.context, now), 'session', 'the 3-day session resume is unchanged');
  const running = { ...thread, pending: { id, seq: 0, text: '' } };
  assert.equal(automationAfterClosed(running, now - 2 * 60 * 60 * 1000, now), running, 'a running request is never cleared');
  const clearedByHand: AutomationThread = { messages: [], cleared: true, draft: 'next' };
  assert.equal(automationAfterClosed(clearedByHand, now - 59 * 60 * 1000, now), clearedByHand, 'a hand-cleared chat keeps its column for an hour');
  assert.deepEqual(automationAfterClosed(clearedByHand, now - 61 * 60 * 1000, now), { messages: [], draft: 'next', archive: undefined, error: undefined, cleared: undefined });
  const fresh: AutomationThread = { messages: [] };
  assert.equal(automationAfterClosed(fresh, now - 61 * 60 * 1000, now), fresh, 'nothing to clear');
});

test('every Automations prompt keeps Lucid on automations without refusing', () => {
  const prompt = automationPrompt('hi');
  assert.match(prompt, /Automations panel/);
  assert.match(prompt, /Open every reply with a sentence about automations/);
  assert.match(prompt, /existing one, creating a new one, or troubleshooting/);
  assert.match(prompt, /greeting or an unrelated message, answer it briefly and then steer back/);
  assert.match(prompt, /Never refuse/);
  assert.match(prompt, /Keep signing secrets out of chat/);
  assert.ok(prompt.endsWith('\n\nhi'), 'the request itself comes last, unchanged');
});

test('a saved automation row asks about what its status shows, appending to a draft', () => {
  assert.equal(automationRowPrompt('Backup', 'Failed'), 'Why did Backup fail, and how do I fix it?');
  assert.equal(automationRowPrompt('Notes', 'Needs review'), 'What needs review in Notes?');
  assert.equal(automationRowPrompt('Briefing', 'Scheduled'), 'What does Briefing do, and when does it run next?');
  assert.equal(automationRowPrompt('Briefing', 'Paused'), 'What does Briefing do, and when does it run next?');
  assert.equal(appendToDraft(undefined, 'Q'), 'Q');
  assert.equal(appendToDraft('  ', 'Q'), 'Q');
  assert.equal(appendToDraft('Also this\n', 'Q'), 'Also this\nQ');
});

test('webhook draft asks for the next action at each setup and delivery stage', () => {
  const rule = { ...signup, name: 'New Lucidity signup' };
  const verifiedAt = new Date(now).toISOString();
  assert.equal(webhookRowPrompt({ ...rule, hasSecret: false }), 'Show me how to connect “New Lucidity signup” and where to save its signing secret.');
  assert.equal(webhookRowPrompt(rule), 'Check whether the signed test for “New Lucidity signup” arrived and help me finish setup.');
  assert.equal(webhookRowPrompt({ ...rule, verifiedAt }), 'Check whether “New Lucidity signup” is ready to enable.');
  assert.equal(webhookRowPrompt({ ...rule, verifiedAt, enabled: true }), 'Check the latest delivery for “New Lucidity signup”.');
});

test('Ask checks the full prompt budget and includes conditional provider help', () => {
  const prompt = automationPrompt('', signup);
  const limit = 8000 - prompt.length;
  assert.equal(checkedAutomationPrompt('a'.repeat(limit), signup).length, 8000);
  assert.throws(() => checkedAutomationPrompt('a'.repeat(limit + 1), signup), /Shorten the draft/);
  assert.match(prompt, /list_webhook_automations.+exact ID/);
  assert.match(prompt, /If the provider is unknown, offer Clerk only as an example.+Testing.+user\.created.+Send Example/);
  assert.match(prompt, /While paused.+verifiedAt.+neither an Activity alert nor a push notification/);
  assert.match(prompt, /If explicitly asked to send a test, use an authorized provider or browser tool/);
  assert.doesNotMatch(automationPrompt('Check the test.', { ...signup, eventType: 'invoice.paid' }), /Clerk/);
});

test('the panel defaults to Sonnet at medium and only resumes a session on the chosen provider', () => {
  assert.deepEqual(DEFAULT_AUTOMATION_MODEL, { provider: 'claude', model: 'sonnet', effort: 'medium' });
  assert.deepEqual(automationModel({ provider: 'codex', model: 'gpt-6.2-sol', effort: 'high' }), { provider: 'codex', model: 'gpt-6.2-sol', effort: 'high' });
  assert.deepEqual(automationModel({ provider: 'codex', model: 'sonnet', effort: 'high' }), DEFAULT_AUTOMATION_MODEL, 'a model on the wrong provider');
  assert.deepEqual(automationModel({ provider: 'claude', model: 'sonnet', effort: 'max' }), DEFAULT_AUTOMATION_MODEL, 'an effort the panel does not offer');
  assert.deepEqual(automationModel(null), DEFAULT_AUTOMATION_MODEL);
  const saved = { sessionId: 'session', updatedAt: now, provider: 'claude' as const };
  assert.equal(automationResume(saved, now, 'claude'), 'session');
  assert.equal(automationResume(saved, now, 'codex'), undefined, 'switching provider starts fresh');
  assert.equal(automationResume({ sessionId: 'old', updatedAt: now }, now, 'claude'), undefined, 'a session saved before the choice existed');
  assert.equal(automationResume({ sessionId: 'old', updatedAt: now }, now), 'old', 'an older computer keeps resuming as before');
  const thread: AutomationThread = { messages: [], pending: { id, seq: 0, text: '', provider: 'codex' } };
  assert.deepEqual(applyAutomationFrame(thread, { type: 'done', requestId: id, seq: 1, text: 'Hi', sessionId: 's' }, now).context, { sessionId: 's', updatedAt: now, provider: 'codex' });
});
