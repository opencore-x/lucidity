import test from 'node:test';
import assert from 'node:assert/strict';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { anchorSteering, settleQueuedMessage, appendTurnDeltas, canResendTurn, canSteerQueued, createSendingTurn, interruptTurn, isActiveTurn, isQueuedTurn, stoppableTurn, transcriptMessages, queuedDraftRestricted, showQueuedSend } from './chat-transcript.js';

test('a snapshot arriving during a delta batch does not duplicate buffered text or reopen a terminal', () => {
  const snapshot: AskMessage = { id: 'reply', role: 'lucid', text: 'one two', state: 'streaming', lastSeq: 2 };
  const chunks = [{ text: 'one', seq: 1 }, { text: ' two', seq: 2 }, { text: ' three', seq: 3 }];
  const live = appendTurnDeltas(snapshot, chunks);
  assert.equal(live.text, 'one two three');
  assert.equal(live.lastSeq, 3);
  const done: AskMessage = { ...snapshot, text: 'Final answer', state: 'done', lastSeq: 4 };
  assert.equal(appendTurnDeltas(done, chunks), done);
});

const active: AskMessage[] = [
  { id: 'active-user', role: 'user', text: 'First request' },
  { id: 'active', role: 'lucid', text: 'Working', state: 'streaming', requestId: 'r1', lastSeq: 4 },
];
function pending(id: string, state: 'sending' | 'queued' = 'queued'): AskMessage[] {
  return [
    {
      id: `${id}-user`,
      role: 'user',
      text: `Request ${id}`,
      images: [{ uri: 'file:///photo.jpg' }],
    },
    { id, role: 'lucid', text: '', state, requestId: `request-${id}`, lastSeq: 1 },
  ];
}
function ids(messages: AskMessage[]): string[] {
  return transcriptMessages(messages).map((message) => message.id);
}

test('queued photos with or without a caption can enter the current turn and retain their preview', () => {
  for (const text of ['Look at this photo', '']) {
    const [prompt, reply] = pending('photo');
    const messages = [...active, { ...prompt!, text }, reply!];
    assert.equal(canSteerQueued(messages, 'photo'), true);
    const settled = settleQueuedMessage(messages, 'photo', 'steer');
    const visible = transcriptMessages(settled);
    assert.deepEqual(visible.find(message => message.id === prompt!.id)?.images, prompt!.images);
    assert.equal(visible.filter(message => message.id === prompt!.id).length, 1);
    assert.equal(settled.some(message => message.id === 'photo'), false);
    assert.equal(canSteerQueued(settled, 'photo'), false);
  }
});

test('queue steering still rejects pending, held, approved handoff and empty messages', () => {
  const [prompt, reply] = pending('photo');
  assert.equal(canSteerQueued([{ ...prompt!, images: [] }, reply!], 'photo'), true);
  assert.equal(canSteerQueued([{ ...prompt!, text: ' ', images: [] }, reply!], 'photo'), false);
  assert.equal(canSteerQueued([reply!], 'photo'), false);
  assert.equal(canSteerQueued([prompt!, reply!], 'missing'), false);
  for (const changed of [
    { ...reply!, state: 'sending' as const },
    { ...reply!, state: 'done' as const },
    { ...reply!, blockedBy: 'interrupted-turn' },
    { ...reply!, agentHandoff: { kind: 'team-request' } as NonNullable<AskMessage['agentHandoff']> },
  ]) assert.equal(canSteerQueued([prompt!, changed], 'photo'), false);
});

test('the phone queues hide actions according to the daemon receipt', () => {
  const [prompt, reply] = pending('next');
  assert.equal(showQueuedSend(reply!), true);
  assert.equal(queuedDraftRestricted([prompt!, reply!], 'next'), false);
  for (const separateTurn of ['scheduled-task', 'team-request', 'linked-continuation', 'reply', 'files', 'video'] as const) {
    const restricted = { ...reply!, separateTurn };
    const messages = [prompt!, restricted];
    assert.equal(showQueuedSend(restricted), false, separateTurn);
    assert.equal(canSteerQueued(messages, 'next'), false, separateTurn);
    assert.equal(queuedDraftRestricted(messages, 'next'), separateTurn !== 'files', separateTurn);
  }
});

test('idle delivery stays in chat across reconnects, failures and completion without claiming to be active', () => {
  const prompt = pending('idle')[0]!;
  const reply = createSendingTurn('idle', 'request-idle', []);
  for (const state of ['sending', 'queued', 'streaming', 'done', 'error', 'incomplete', 'cancelled'] as const) {
    const messages = [prompt, { ...reply, state }];
    assert.deepEqual(transcriptMessages(messages), messages);
    assert.equal(isQueuedTurn(messages[1]), false);
  }
  const recovering = interruptTurn({ ...reply, lastSeq: 1 }, 'Reconnecting');
  assert.deepEqual(transcriptMessages([prompt, recovering]), [prompt, recovering]);
  assert.equal(recovering.state, 'sending');
  assert.equal(recovering.lastSeq, 1);
  assert.equal(isActiveTurn(recovering), false);
  assert.equal(stoppableTurn([recovering]), undefined);
});

test('active, recovering and waiting predecessors queue new input; settled turns allow direct chat', () => {
  for (const state of ['sending', 'queued', 'streaming', 'interrupted', 'done', 'error', 'incomplete', 'cancelled'] as const) {
    const previous = { ...active[1]!, state };
    const next = createSendingTurn('next', 'request-next', [previous]);
    assert.equal(isQueuedTurn(next), ['sending', 'queued', 'streaming', 'interrupted'].includes(state), state);
  }
  assert.equal(isQueuedTurn(createSendingTurn('next', 'request-next', [{ ...active[1]!, observed: true }])), true);
});

test('sending and queued pairs stay outside the transcript without losing saved input or receipts', () => {
  const messages = [...active, ...pending('next'), ...pending('sending', 'sending')];
  const snapshot = structuredClone(messages);
  assert.deepEqual(transcriptMessages(messages), active);
  assert.deepEqual(messages, snapshot);
  assert.equal(transcriptMessages(messages)[1], messages[1]);
});

test('starting a queued turn reveals its prompt once and leaves subsequent input in the queue', () => {
  const messages = [...active, ...pending('next'), ...pending('later')];
  const running = messages.map((message) =>
    message.id === 'next' ? { ...message, state: 'streaming' as const } : message
  );
  assert.deepEqual(ids(running), ['active-user', 'active', 'next-user', 'next']);
  assert.deepEqual(transcriptMessages(running)[2]?.images, [{ uri: 'file:///photo.jpg' }]);
  const completed = running.map((message) =>
    message.id === 'next' ? { ...message, state: 'done' as const, text: 'Finished' } : message
  );
  assert.deepEqual(ids(completed), ids(running));
});

test('a steering acknowledgement reveals the retained prompt while cancellation removes the pair', () => {
  const messages = [...active, ...pending('next')];
  const steered = messages.filter((message) => message.id !== 'next');
  assert.deepEqual(ids(steered), ['active-user', 'active', 'next-user']);
  const cancelled = messages.filter((message) => !message.id.startsWith('next'));
  assert.deepEqual(transcriptMessages(cancelled), active);
});

test('failed delivery reveals the prompt and error so it can be retried', () => {
  for (const state of ['error', 'incomplete'] as const) {
    const messages = pending('failed').map((message) =>
      message.role === 'lucid' ? { ...message, state, note: 'Could not deliver' } : message
    );
    assert.deepEqual(transcriptMessages(messages), messages);
  }
});

test('a long queue cannot displace the active response from the transcript window', () => {
  const messages = [...active, ...Array.from({ length: 50 }, (_, i) => pending(`q${i}`)).flat()];
  assert.deepEqual(transcriptMessages(messages).slice(-40), active);
});

test('reconnecting preserves pending visibility and recovery receipts', () => {
  const messages = [...active, ...pending('next'), ...pending('sending', 'sending')];
  const interrupted = messages.map((message) =>
    message.role === 'lucid' ? interruptTurn(message, 'Reconnecting') : message
  );
  assert.deepEqual(ids(interrupted), ['active-user', 'active']);
  assert.equal(interrupted[1]?.state, 'interrupted');
  assert.equal(interrupted[1]?.lastSeq, 4);
  assert.equal(interrupted[3]?.state, 'queued');
  assert.equal(interrupted[3]?.requestId, 'request-next');
  assert.equal(interrupted[3]?.lastSeq, 1);
  assert.equal(interrupted[5]?.state, 'sending');
});

test('activity and Stop survive connection gaps until the turn actually settles', () => {
  const started = active[1]!;
  const recovering = interruptTurn(started, 'Checking saved output');
  for (const turn of [started, recovering, { ...recovering, state: 'streaming' as const }]) {
    const messages = [active[0]!, turn, ...pending('next')];
    assert.equal(isActiveTurn(turn), true);
    assert.equal(stoppableTurn(messages)?.requestId, 'r1');
    assert.deepEqual(ids(messages), ['active-user', 'active']);
  }
  for (const state of ['done', 'cancelled', 'incomplete', 'error', 'sending', 'queued'] as const) {
    const settled = { ...started, state };
    assert.equal(isActiveTurn(settled), false, state);
    assert.equal(stoppableTurn([settled, ...pending('next')]), undefined, state);
  }
});

test('Stop targets the latest local active turn after recovery, never queued or observed work', () => {
  const recovering = interruptTurn(active[1]!);
  const newer = { ...recovering, id: 'newer', requestId: 'newer-request' };
  const observed = { ...newer, id: 'observed', requestId: 'remote', observed: true };
  assert.equal(stoppableTurn([recovering, newer, observed, ...pending('next')]), newer);
  assert.equal(stoppableTurn([recovering, newer], recovering.id), recovering);
  assert.equal(stoppableTurn([recovering, newer, ...pending('next')], 'next'), newer);
  assert.equal(stoppableTurn([recovering, newer, observed], observed.id), newer);
  assert.equal(isActiveTurn(observed), true);
  assert.equal(stoppableTurn([observed]), undefined);
  assert.equal(stoppableTurn([{ ...newer, requestId: undefined }]), undefined);
  assert.equal(isActiveTurn({ ...newer, role: 'user' }), false);
});

test('notices, observed responses and unpaired user input remain in the transcript', () => {
  const messages: AskMessage[] = [
    { id: 'notice', role: 'notice', text: 'New session' },
    {
      id: 'observed',
      role: 'lucid',
      text: 'From another device',
      state: 'streaming',
      observed: true,
    },
    { id: 'user', role: 'user', text: 'Steered input' },
  ];
  assert.deepEqual(transcriptMessages(messages), messages);
  assert.deepEqual(transcriptMessages([]), []);
});

test('uncertain side effects require review before a new instruction, not one-tap resend', () => {
  const message: AskMessage = { id: 'reply', role: 'lucid', text: 'Changing files', state: 'error' };
  assert.equal(canResendTurn(message), true);
  assert.equal(canResendTurn({ ...message, errorCode: 'interrupted_unknown' }), false);
  assert.equal(canResendTurn({ ...message, resent: true }), false);
});


test('steered queued input splits the live response at acknowledgement without changing its receipt', () => {
  const original = [...active, ...pending('next'), ...pending('later')];
  const steered = settleQueuedMessage(original, 'next', 'steer');
  const continued = steered.map(m => m.id === 'active' ? { ...m, text: 'Working, then corrected', lastSeq: 8 } : m);
  const shown = transcriptMessages(continued);
  assert.deepEqual(shown.map(m => m.text), ['First request', 'Working', 'Request next', ', then corrected']);
  assert.equal(shown.at(-1)?.id, 'active');
  assert.equal(shown.at(-1)?.requestId, 'r1');
  assert.equal(shown.at(-1)?.lastSeq, 8);
  assert.equal(stoppableTurn(continued)?.text, 'Working, then corrected');
  assert.equal(original[3]?.state, 'queued');
});

test('multiple corrections retain prior progress, tool positions and the final answer below input', () => {
  const first = anchorSteering({ id: 's1', role: 'user', text: 'First correction' }, active[1]!);
  const mid: AskMessage = { ...active[1]!, text: 'Working again', tools: [{ name: 'Read', afterChars: 8 }] };
  const second = anchorSteering({ id: 's2', role: 'user', text: 'Second correction' }, mid);
  const done: AskMessage = { ...mid, state: 'done', text: 'Final answer', log: 'Working again after correction', tools: [...mid.tools!, { name: 'Edit', afterChars: 15 }] };
  const shown = transcriptMessages([active[0]!, done, first, second]);
  assert.deepEqual(shown.map(m => m.text), ['First request', 'Working', 'First correction', ' again', 'Second correction', 'Final answer']);
  assert.equal(shown[3]?.tools?.[0]?.afterChars, 1);
  assert.equal(shown.at(-1)?.tools?.[0]?.afterChars, 2);
  assert.equal(shown.at(-1)?.log, ' after correction');
  assert.equal(shown.filter(m => m.requestId === 'r1').length, 1);
  assert.deepEqual(transcriptMessages([first]), [first]); // Missing older history never hides input.
});

test('queue cancellation removes both messages and repeated steering receipts are idempotent', () => {
  const messages = [...active, ...pending('next')];
  assert.deepEqual(settleQueuedMessage(messages, 'next', 'cancel'), active);
  const once = settleQueuedMessage(messages, 'next', 'steer');
  assert.deepEqual(settleQueuedMessage(once, 'next', 'steer'), once);
});
