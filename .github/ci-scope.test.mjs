import { test } from 'node:test';
import assert from 'node:assert/strict';
import { affectedPackages, changedFiles, workspaces } from './ci-scope.mjs';

const packages = workspaces();
const select = (...files) => affectedPackages(files, packages);

test('documentation avoids verification, but a runtime persona is code', () => {
  assert.deepEqual(select('docs/daily-planning.md', 'apps/mobile/README.md'), []);
  assert.ok(select('packages/runtime/src/persona/lucid.md').includes('@lucidity/runtime'));
});

test('mobile-only changes do not select API or database tests', () => {
  assert.deepEqual(select('apps/mobile/app/index.tsx'), ['@lucidity/mobile']);
});

test('database and shared changes select their consumers transitively', () => {
  assert.ok(select('packages/db/drizzle/0058.sql').includes('@lucidity/api'));
  assert.ok(select('packages/shared/src/task.ts').includes('@lucidity/mobile'));
  assert.ok(select('packages/decisions/src/dayPlan.ts').includes('@lucidity/daemon'));
});

test('configuration, unknown files and unavailable comparison run all packages', () => {
  const all = packages.map((pkg) => pkg.name).sort();
  for (const file of ['pnpm-lock.yaml', 'turbo.json', '.github/workflows/ci.yml', 'new-workspace/index.ts']) {
    assert.deepEqual(select(file), all);
  }
  assert.deepEqual(affectedPackages(null, packages), all);
  assert.equal(changedFiles('', 'head'), null);
  assert.equal(changedFiles('a'.repeat(40), 'b'.repeat(40), () => { throw new Error('missing base'); }), null);
});

test('renames retain both old and new package paths in selection', () => {
  const files = changedFiles('a'.repeat(40), 'b'.repeat(40), (_, args) => {
    assert.ok(args.includes('a'.repeat(40) + '...' + 'b'.repeat(40)));
    assert.ok(args.includes('--no-renames'));
    return 'apps/mobile/old.ts\0apps/web/new.ts\0';
  });
  assert.deepEqual(affectedPackages(files, packages), ['@lucidity/mobile', '@lucidity/web']);
});
