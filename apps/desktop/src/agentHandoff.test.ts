import test from 'node:test';
import assert from 'node:assert/strict';
import { assignmentSource, handoffWorkspace } from './agentHandoff.js';
import type { Workspace } from './protocol.js';

const workspaces = [
  { id: 'main', repoId: 'repo', isolated: false, name: 'Main' },
  { id: 'worker', repoId: 'repo', isolated: true, workerId: 'worker-id', name: 'Renamed worktree', opened: false },
  { id: 'other', repoId: 'other-repo', isolated: true, workerId: 'worker-id', name: 'Original title' },
] as Workspace[];
const handoff = { sender: 'Original title', message: 'Please review.', sourceConversationId: JSON.stringify(['code', 'repo', 'worker-id']) };

test('handoff navigation finds closed or renamed worktrees by repository and stable source ID', () => {
  assert.equal(handoffWorkspace(handoff, workspaces)?.id, 'worker');
  assert.equal(handoffWorkspace({ ...handoff, sourceConversationId: JSON.stringify(['code', 'repo', 'in-place']) }, workspaces)?.id, 'main');
  assert.equal(handoffWorkspace(handoff, workspaces.filter(workspace => workspace.id !== 'worker')), undefined);
});

test('handoff navigation never guesses from a title or teammate identity', () => {
  for (const sourceConversationId of [undefined, '', 'not json', '{}', 'null', '["code","repo"]', '["chat","repo","worker-id"]', '["code","repo",1]']) {
    assert.equal(handoffWorkspace({ ...handoff, sourceConversationId }, workspaces), undefined);
  }
  assert.equal(handoffWorkspace({ ...handoff, kind: 'team-request' }, workspaces), undefined);
});

test('a display assignment requires matching daemon attribution, scope, turn and target', () => {
  const packet = { version: 1, requestId: 'run', message: handoff.message,
    source: { repoId: 'repo', conversationId: handoff.sourceConversationId },
    target: { repoId: 'repo', conversationId: JSON.stringify(['code', 'repo', 'target']) },
    context: { taskId: '01900000-0000-7000-8000-000000000001' } };
  const run = { requestId: 'run', prompt: JSON.stringify(packet), agentHandoff: handoff, frames: [], terminated: false };
  assert.deepEqual(assignmentSource(run, 'repo', 'target'), { repoId: 'repo', workerId: 'worker-id' });
  assert.equal(assignmentSource(run, 'repo', 'wrong'), undefined);
  assert.equal(assignmentSource(run, 'other-repo', 'target'), undefined);
  for (const changes of [
    { terminated: true }, { agentHandoff: undefined }, { requestId: 'other' }, { prompt: 'not a handoff' },
    { agentHandoff: { ...handoff, kind: 'team-request' as const } },
    { agentHandoff: { ...handoff, sourceConversationId: '["code","repo","other"]' } },
    { prompt: JSON.stringify({ ...packet, context: { outcome: ' ' } }) },
    { prompt: JSON.stringify({ ...packet, version: 2 }) },
  ]) assert.equal(assignmentSource({ ...run, ...changes }, 'repo', 'target'), undefined);
});
