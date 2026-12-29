import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertRelease, findApproval, repository, validateReceipt } from './verify.mjs';

const sha = 'a'.repeat(40);
const run = { id: 123, run_attempt: 1, status: 'completed', conclusion: 'success', path: '.github/workflows/prerelease.yml', event: 'pull_request', repository: { full_name: repository }, head_repository: { full_name: repository }, head_sha: sha };
const receipt = { schema: 1, repository, runId: 123, attempt: 1, commit: sha, head: sha, tree: sha, base: 'b'.repeat(40), pr: 9, scope: { api: true }, approved: true };
test('exact tree permits a real merge commit while binding PR base/head and attempt', () => {
  assert.equal(validateReceipt(receipt, run, { tree: sha, kind: 'mobile', pr: 9, head: sha, base: receipt.base }), receipt);
  for (const changed of [{ tree: 'c'.repeat(40) }, { head: 'c'.repeat(40) }, { base: 'c'.repeat(40) }, { pr: 10 }]) {
    assert.throws(() => validateReceipt(receipt, run, { tree: sha, pr: 9, head: sha, base: receipt.base, ...changed }));
  }
});
test('failed, skipped, cancelled, wrong workflow, fork and stale attempt cannot authorize a release', () => {
  for (const changed of [{ conclusion: 'failure' }, { conclusion: 'skipped' }, { conclusion: 'cancelled' }, { status: 'in_progress' }, { path: '.github/workflows/ci.yml' }, { run_attempt: 2 }, { event: 'push' }, { event: 'workflow_dispatch', head_branch: 'dev' }, { head_repository: { full_name: 'someone/fork' } }]) {
    assert.throws(() => validateReceipt(receipt, { ...run, ...changed }, { tree: sha }));
  }
  assert.throws(() => validateReceipt({ ...receipt, approved: false }, run, { tree: sha }));
  assert.throws(() => validateReceipt({ ...receipt, scope: {} }, run, { tree: sha, kind: 'api' }), /packaging/);
});
test('dirty or unpromoted releases never reach approval or publication', () => {
  const dependencies = { runCommand: (_, args) => args[0] === 'status' ? '' : sha, get: () => ({ object: { sha } }), approve: () => receipt };
  assert.equal(assertRelease('mobile', dependencies), receipt);
  assert.throws(() => assertRelease('mobile', { ...dependencies, runCommand: () => '?? source.js', approve: () => assert.fail() }), /clean/);
  assert.throws(() => assertRelease('mobile', { ...dependencies, get: () => ({ object: { sha: 'b'.repeat(40) } }), approve: () => assert.fail() }), /current main/);
});

test('desktop publication needs approval with desktop packaging for the exact tree', () => {
  const expected = { kind: 'desktop', tree: sha };
  assert.throws(() => validateReceipt(receipt, run, expected), /desktop packaging/);
  const desktop = { ...receipt, scope: { desktop: true } };
  assert.equal(assertRelease('desktop', {
    runCommand: (_, args) => args[0] === 'status' ? '' : sha,
    get: () => ({ object: { sha } }),
    approve: candidate => validateReceipt(desktop, run, candidate),
  }), desktop);
});

test('an explicit prerelease run verifies its own receipt without searching newer runs', () => {
  const desktop = { ...receipt, scope: { desktop: true } };
  const endpoints = [];
  assert.deepEqual(findApproval({ kind: 'desktop', tree: sha }, {
    runId: '123',
    get: endpoint => {
      endpoints.push(endpoint);
      if (endpoint === 'actions/runs/123') return run;
      assert.equal(endpoint, 'actions/runs/123/artifacts?per_page=100');
      return { artifacts: [{ name: 'prerelease-receipt', expired: false }] };
    },
    runCommand: (tool, args) => {
      assert.equal(tool, 'gh');
      assert.deepEqual(args.slice(0, -1), ['run', 'download', '123', '--repo', repository, '--name', 'prerelease-receipt', '--dir']);
      writeFileSync(join(args.at(-1), 'prerelease-receipt.json'), JSON.stringify(desktop));
    },
  }), desktop);
  assert.deepEqual(endpoints, ['actions/runs/123', 'actions/runs/123/artifacts?per_page=100']);
});
