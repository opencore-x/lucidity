import test from 'node:test';
import assert from 'node:assert/strict';
import { selectedWorktree, selectionKey } from './worktree-selection';
import type { WorkerLane } from '../hooks/useWorktrees';
const lane = (workerId: string, repoId: string): WorkerLane => ({
  workerId,
  repoId,
  computerId: 'mac',
  title: workerId,
  brief: '',
  status: 'review',
  messages: [],
});
const workers = {
  delhi: lane('delhi', 'jaquar'),
  chicago: lane('chicago', 'lucidity'),
};
test('each repository remembers its own selected worktree, including an explicit Main choice', () => {
  const saved = JSON.parse(
    JSON.stringify({
      [selectionKey('mac', 'jaquar')]: 'delhi',
      [selectionKey('mac', 'lucidity')]: 'chicago',
    }),
  );
  assert.equal(selectedWorktree(saved, workers, 'mac', 'jaquar'), 'delhi');
  assert.equal(selectedWorktree(saved, workers, 'mac', 'lucidity'), 'chicago');
  saved[selectionKey('mac', 'jaquar')] = null;
  assert.equal(selectedWorktree(saved, workers, 'mac', 'jaquar'), null);
  assert.equal(selectedWorktree(saved, workers, 'mac', 'lucidity'), 'chicago');
});
test('unknown, archived, mismatched-repository and other-computer selections fall back to Main', () => {
  for (const id of [null, 'missing', 'chicago'])
    assert.equal(
      selectedWorktree(
        { [selectionKey('mac', 'jaquar')]: id },
        workers,
        'mac',
        'jaquar',
      ),
      null,
    );
  const saved = { [selectionKey('mac', 'jaquar')]: 'delhi' };
  assert.equal(
    selectedWorktree(
      saved,
      { ...workers, delhi: { ...workers.delhi, archived: true } },
      'mac',
      'jaquar',
    ),
    null,
  );
  assert.equal(selectedWorktree(saved, workers, 'laptop', 'jaquar'), null);
  assert.equal(
    selectedWorktree(
      { [selectionKey('laptop', 'jaquar')]: 'delhi' },
      workers,
      'laptop',
      'jaquar',
    ),
    null,
  );
});
