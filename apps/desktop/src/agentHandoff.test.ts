import test from 'node:test';
import assert from 'node:assert/strict';
import { handoffWorkspace } from './agentHandoff.js';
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
