import assert from 'node:assert/strict';
import test from 'node:test';
import type { Workspace } from '../../apps/desktop/src/protocol.js';
import { diagnoseTurn, inspectProjection } from './convergence.js';

const turn = { requestId: 'turn-id', workspaceId: 'workspace-id', prompt: 'synthetic-prompt-keep-out-of-diagnostics' };
const prompt = { id: 'turn-id:user', role: 'user' as const, text: turn.prompt };
const correctReply = { id: 'turn-id:reply', role: 'assistant' as const, text: 'Fixture reply' };

function view(messages: Workspace['messages'], workspaceId = turn.workspaceId) {
  return { workspaces: [{ id: workspaceId, messages }] };
}

test('diagnostics distinguish the current failed predicate from an earlier terminal projection', () => {
  const sender = view([prompt, { ...correctReply, live: true },
    { ...correctReply, text: 'synthetic-reply-keep-out-of-diagnostics', live: false }]);
  const observer = view([correctReply]);
  const durable = { state: 'done', eventCursor: 4, terminalType: 'done', terminalCode: null };
  const result = diagnoseTurn(turn, { sender, observer }, false, [
    { id: turn.requestId, stage: 'senderTerminal', ms: 10 },
    { id: turn.requestId, stage: 'observerTerminal', ms: 11 },
    { id: turn.requestId, stage: 'senderDelta', ms: 8 },
    { id: 'other-turn', stage: 'observerDelta', ms: 9 },
  ], durable);

  assert.deepEqual(result.peers, [
    { peer: 'sender', workspacePresent: true, promptPresent: true, promptTextMatches: true, replyPresent: true,
      replyLive: true, replyTextMatches: true, terminalReplyMatches: false, reviewMatches: false, converged: false,
      priorDeltaProjection: true, priorTerminalProjection: true },
    { peer: 'observer', workspacePresent: true, promptPresent: false, promptTextMatches: false, replyPresent: true,
      replyLive: false, replyTextMatches: true, terminalReplyMatches: true, reviewMatches: false, converged: false,
      priorDeltaProjection: false, priorTerminalProjection: true },
  ]);
  assert.deepEqual(result.durableState, durable);
  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /synthetic-prompt|synthetic-reply|Fixture reply/);
});

test('diagnostics retain the projection and review requirements', () => {
  const wrongWorkspace = view([prompt, correctReply], 'different-workspace');
  const { peers } = diagnoseTurn(turn, { observer: wrongWorkspace }, false, [], null);
  assert.ok(peers.every(peer => !peer.workspacePresent && !peer.replyPresent && peer.replyLive === null && !peer.converged));
  assert.equal(inspectProjection({ messages: [prompt, correctReply] }, turn, false).converged, true);
  assert.equal(inspectProjection({ messages: [{ ...prompt, text: 'different' }, correctReply] }, turn, false).converged, false);
  assert.equal(inspectProjection({ messages: [prompt, correctReply] }, turn, true).converged, false);
  assert.equal(inspectProjection({ messages: [prompt], reviewRequestId: turn.requestId }, turn, true).converged, true);
});
