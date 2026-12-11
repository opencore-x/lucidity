import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PRERELEASE_WORKFLOWS, releaseScope, requireResults } from './prerelease-policy.mjs';

test('release scope retains keyboard coverage for any mobile change, including OTA JS', () => {
  assert.equal(releaseScope(['apps/mobile/app/index.tsx']).keyboard, true);
  assert.equal(releaseScope(['apps/mobile/package.json']).keyboard, true);
  assert.equal(releaseScope(['apps/api/src/index.ts']).keyboard, false);
  assert.equal(releaseScope(['apps/api/src/index.ts']).api, true);
  assert.equal(releaseScope(['apps/mobile/lib/request-timeout.ts']).pilot, true);
});
test('shared tooling and missing diffs fail safe to the full candidate suite', () => {
  for (const files of [null, ['pnpm-lock.yaml'], ['.github/actions/verify/other.yml'], ['.github/install-ci.sh'], ['packages/shared/package.json'], ['packages/runtime/tsconfig.json'], ['packages/db/package.json'], ['packages/db/drizzle.config.ts'], ['npm/package.json']]) {
    assert.ok(Object.values(releaseScope(files)).every(Boolean));
  }
});

test('server database changes retain API and replication without native packaging', () => {
  const scope = releaseScope(['packages/db/src/schema/earlyPreview.ts', 'packages/db/drizzle/0090_early_preview_testers.sql', 'packages/db/drizzle/meta/_journal.json']);
  assert.deepEqual(scope, { verify: true, api: true, sync: true, pilot: false, watch: false, keyboard: false, desktop: false });
  const needs = { plan: { result: 'success' }, ...Object.fromEntries(Object.entries(scope).map(([key, required]) => [key, { result: required ? 'success' : 'skipped' }])) };
  assert.doesNotThrow(() => requireResults(scope, needs));
  for (const job of ['verify', 'api', 'sync']) {
    for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
      assert.throws(() => requireResults(scope, { ...needs, [job]: { result } }));
    }
  }
});

test('public presentation changes do not require replication', () => {
  for (const file of ['apps/api/assets/website/styles.css', 'apps/api/assets/website/preview.js', 'apps/api/src/routes/marketingPage.ts', 'apps/api/src/routes/publicInformation.test.ts', 'apps/api/scripts/check-website.mjs']) {
    assert.deepEqual(releaseScope([file]), { verify: true, api: true, sync: false, pilot: false, watch: false, keyboard: false, desktop: false });
  }
  assert.equal(releaseScope(['apps/api/assets/website/styles.css', 'apps/api/src/routes/tasks.ts']).sync, true);
});

test('selector edits still require guard verification and preserve mixed native scope', () => {
  const selectors = ['.github/ci-scope.mjs', '.github/ci-scope.test.mjs', '.github/prerelease-policy.mjs', '.github/prerelease-policy.test.mjs', '.github/workflows/ci.yml'];
  assert.deepEqual(releaseScope(selectors), { verify: true, api: false, sync: false, pilot: false, watch: false, keyboard: false, desktop: false });
  for (const file of ['apps/mobile/app/index.tsx', 'apps/desktop/src/main.ts', 'apps/mobile/watch/Watch.swift', 'packages/shared/src/task.ts', 'infra/unknown.yml']) {
    assert.deepEqual(releaseScope([...selectors, file]), releaseScope([file]));
  }
});
test('desktop changes require packaging acceptance at promotion', () => {
  assert.equal(releaseScope(['apps/desktop/renderer/App.tsx']).desktop, true);
  assert.equal(releaseScope(['apps/api/src/index.ts']).desktop, false);
  const scope = releaseScope(['apps/desktop/renderer/App.tsx']);
  const needs = { plan: { result: 'success' }, ...Object.fromEntries(Object.entries(scope).map(([key, required]) => [key, { result: required ? 'success' : 'skipped' }])) };
  assert.doesNotThrow(() => requireResults(scope, needs));
  for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
    assert.throws(() => requireResults(scope, { ...needs, desktop: { result } }), /desktop/);
  }
  const { desktop, ...oldScope } = scope;
  assert.throws(() => requireResults(oldScope, needs), /scope/);
});
test('docs still get a successful aggregate without expensive native jobs', () => {
  const scope = releaseScope(['docs/test.md']);
  const needs = { plan: { result: 'success' }, ...Object.fromEntries(Object.entries(scope).map(([key, required]) => [key, { result: required ? 'success' : 'skipped' }])) };
  assert.doesNotThrow(() => requireResults(scope, needs));
});
test('failed, missing, cancelled or skipped required native checks block approval', () => {
  const scope = releaseScope(null);
  const needs = Object.fromEntries(['plan', ...Object.keys(scope)].map((key) => [key, { result: 'success' }]));
  for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
    assert.throws(() => requireResults(scope, { ...needs, keyboard: { result } }), /keyboard/);
  }
  assert.throws(() => requireResults(scope, { ...needs, plan: { result: 'failure' } }), /planning/);
  assert.throws(() => requireResults({}, needs), /scope/);
  assert.throws(() => requireResults({ ...scope, verify: false }, needs), /scope/);
});

const none = { verify: true, api: false, sync: false, pilot: false, watch: false, keyboard: false, desktop: false };

test('the workflow map matches the workflows prerelease.yml actually calls', () => {
  const called = [...readFileSync(new URL('./workflows/prerelease.yml', import.meta.url), 'utf8')
    .matchAll(/uses: \.\/\.github\/workflows\/([^\s]+\.yml)/g)].map((match) => match[1]);
  const jobs = new Set(['ci.yml', ...Object.keys(PRERELEASE_WORKFLOWS)]);
  assert.deepEqual([...new Set(called)].sort(), [...jobs].sort());
});

test('a workflow edit selects only the job it feeds, and release-only workflows select none', () => {
  assert.deepEqual(releaseScope(['.github/workflows/desktop-package.yml']), { ...none, desktop: true });
  assert.deepEqual(releaseScope(['.github/workflows/code-keyboard.yml']), { ...none, keyboard: true });
  assert.deepEqual(releaseScope(['.github/workflows/api-package.yml']), { ...none, api: true });
  for (const file of ['mobile-beta', 'api-deploy', 'api-release-note', 'npm-package', 'provider-updates', 'mobile-sync-app', 'brand-new']) {
    assert.deepEqual(releaseScope([`.github/workflows/${file}.yml`]), none);
  }
});

test('library source reaches only the apps that depend on it', () => {
  assert.deepEqual(releaseScope(['packages/runtime/src/executor/claudeAgent.ts']), { ...none, desktop: true });
  assert.deepEqual(releaseScope(['packages/mcp-server/src/turnIds.ts']), { ...none, desktop: true });
  assert.deepEqual(releaseScope(['packages/notes/src/index.ts']), { ...none, desktop: true });
  assert.ok(Object.values(releaseScope(['packages/shared/src/task.ts'])).every(Boolean));
  assert.ok(Object.values(releaseScope(['packages/shared/src/task.ts', 'packages/runtime/src/a.ts'])).every(Boolean));
  assert.ok(Object.values(releaseScope(['packages/not-a-package/src/a.ts'])).every(Boolean));
});
