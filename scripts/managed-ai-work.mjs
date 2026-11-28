import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

// Two deliberately small real-provider turns, with no requested file or external changes.
export async function activeAiAcceptance({ provider = 'codex', uuidv7, replies, events, socket }) {
  assert.ok(['codex', 'claude'].includes(provider), 'Unsupported acceptance provider');
  const first = uuidv7(), second = uuidv7();
  const send = value => socket().send(JSON.stringify(value));
  const frames = id => events.get(id) ?? [];
  const terminal = id => frames(id).find(f => ['done', 'error', 'cancelled'].includes(f.type));
  async function until(check, label, timeout = 180_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      for (const id of [first, second]) {
        const end = terminal(id);
        if (end && end.type !== 'done') throw Error(`AI acceptance ${end.type}: ${end.code ?? ''} ${end.message ?? ''}`);
      }
      const result = check(); if (result) return result;
      await delay(25);
    }
    throw Error(`Timed out waiting for ${label}`);
  }
  const base = { kind: 'code', senderKind: 'human', repoId: 'acceptance', mode: 'in-place', provider, stream: true, queue: true };
  const prompt = token => `This is an isolated acceptance test. Reply with exactly ${token}. Do not use tools, inspect files, change files, create commits, update metadata or contact anyone. No explanation.`;
  const release = async () => {
    for (const id of [first, second]) if (!terminal(id) && socket()?.readyState === 1)
      send({ id: uuidv7(), kind: 'cancel', targetId: id });
  };
  try {
    const discovery = uuidv7();
    send({ id: discovery, kind: 'models', provider });
    const available = await until(() => replies.get(discovery), 'provider authentication and model discovery');
    assert.equal(available.kind, 'models', available.message ?? 'Provider discovery failed');
    assert.ok(available.models.length > 0, 'Provider must return available models');
    console.log(`${provider} authentication and model discovery passed before dispatch.`);
    send({ ...base, id: first, prompt: prompt('LUCIDITY_FIRST_OK') });
    send({ ...base, id: second, afterRequestId: first, prompt: prompt('LUCIDITY_SECOND_OK') });
    await until(() => frames(first).some(f => f.type === 'queue_state' && f.state === 'running')
      && frames(second).some(f => f.type === 'queue_state' && f.state === 'queued'), 'active and queued AI turns');
    assert.equal(terminal(first), undefined, 'Need an active first turn to exercise update drain');
  } catch (error) { await release(); throw error; }
  return {
    release,
    beforeControlLoss() {
      assert.equal(terminal(first), undefined, 'Need an active AI turn when supervisor IPC is lost');
      assert.equal(frames(second).some(f => f.type === 'queue_state' && f.state === 'running'), false);
    },
    async duringControlLoss() {
      const done = await until(() => terminal(first), 'active AI completion after supervisor IPC loss');
      assert.match(done.text, /LUCIDITY_FIRST_OK/);
      assert.equal(frames(second).some(f => f.type === 'queue_state' && f.state === 'running'), false,
        'Queued work must remain saved until a replacement supervisor resumes admission');
    },
    async reconnect(disconnect) {
      assert.equal(terminal(first), undefined, 'Need an active AI turn when the relay drops');
      await disconnect();
      // A completion may have been sent into the retired socket. Recover receipts
      // through the same pull path used by a returning client, without resubmission.
      for (const id of [first, second]) send({ id: uuidv7(), kind: 'pull', targetId: id, sinceSeq: 0 });
      console.log('Relay reconnected during the real AI turn; requested durable receipt replay.');
    },
    async duringUpdate(activation, phases) {
      assert.equal(terminal(first), undefined, 'Need an active AI turn when the update starts');
      let settled = false; void activation.finally(() => { settled = true; }).catch(() => {});
      await until(() => phases.at(-1) === 'waiting_for_work', 'AI drain');
      assert.equal(settled, false);
      assert.equal(frames(second).some(f => f.type === 'queue_state' && f.state === 'running'), false, 'Queued follow-up must not start while draining');
      const blocked = uuidv7(); send({ ...base, id: blocked, prompt: prompt('MUST_NOT_RUN') });
      await until(() => replies.get(blocked), 'new work rejection');
      assert.equal(replies.get(blocked).code, 'daemon_updating');
      const done = await until(() => terminal(first), 'first real provider response');
      assert.match(done.text, /LUCIDITY_FIRST_OK/);
    },
    async afterUpdate() {
      const done = await until(() => terminal(second), 'queued real provider response after replacement');
      assert.match(done.text, /LUCIDITY_SECOND_OK/);
      const saved = [terminal(first), terminal(second)];
      assert.ok(saved.every(f => typeof f.sessionId === 'string'));
      assert.equal(saved[1].sessionId, saved[0].sessionId, 'Queued continuation must resume the same provider session');
      for (const [index, id] of [first, second].entries()) {
        events.set(id, []);
        send({ id: uuidv7(), kind: 'pull', targetId: id, sinceSeq: 0 });
        const replay = await until(() => terminal(id), 'saved AI completion replay');
        assert.equal(replay.text, saved[index].text);
        assert.equal(replay.sessionId, saved[index].sessionId);
        assert.equal(replay.seq, saved[index].seq);
      }
      console.log(`Real ${provider} first turn and queued continuation completed; durable results replayed after replacement.`);
    },
  };
}
