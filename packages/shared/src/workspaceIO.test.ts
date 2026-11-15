import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceIOCommandSchema, WORKSPACE_IO_READ_ACTIONS } from './workspaceIO.js';

test('editor requests require an explicit registered workspace and bounded input', () => {
  const command = { repoId: 'repo', checkout: true, operation: { action: 'read', path: 'src/index.ts' } };
  assert.equal(WorkspaceIOCommandSchema.safeParse(command).success, true);
  assert.equal(WorkspaceIOCommandSchema.safeParse({ ...command, checkout: false }).success, false);
  assert.equal(WorkspaceIOCommandSchema.safeParse({ ...command, workerId: '01900000-0000-7000-8000-000000000001' }).success, false);
  for (const operation of [
    { action: 'save', path: 'a', version: 'fake', text: 'text' },
    { action: 'terminalWrite', data: 'x'.repeat(64001) },
    { action: 'terminalOpen', cols: 10000, rows: 24 },
    { action: 'openRepository', path: '/tmp/arbitrary' },
  ]) assert.equal(WorkspaceIOCommandSchema.safeParse({ ...command, operation }).success, false);
});

test('shell input is bounded and only reading results is an observer action', () => {
  const input = { repoId: 'repo', checkout: true, operation: { action: 'shellStart', id: '01900000-0000-7000-8000-000000000001', command: 'git status' } };
  assert.equal(WorkspaceIOCommandSchema.safeParse(input).success, true);
  for (const command of ['', '  ', 'x'.repeat(10001)])
    assert.equal(WorkspaceIOCommandSchema.safeParse({ ...input, operation: { ...input.operation, command } }).success, false);
  assert.equal(WORKSPACE_IO_READ_ACTIONS.has('shellList'), true);
  assert.equal(WORKSPACE_IO_READ_ACTIONS.has('shellStart'), false);
  assert.equal(WORKSPACE_IO_READ_ACTIONS.has('shellStop'), false);
});
