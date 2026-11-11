import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseScope, requireResults } from './prerelease-policy.mjs';

test('release scope retains keyboard coverage for any mobile change, including OTA JS', () => {
  assert.equal(releaseScope(['apps/mobile/app/index.tsx']).keyboard, true);
  assert.equal(releaseScope(['apps/mobile/package.json']).keyboard, true);
  assert.equal(releaseScope(['apps/api/src/index.ts']).keyboard, false);
  assert.equal(releaseScope(['apps/api/src/index.ts']).api, true);
  assert.equal(releaseScope(['apps/mobile/lib/request-timeout.ts']).pilot, true);
});
test('shared tooling and missing diffs fail safe to the full candidate suite', () => {
  for (const files of [null, ['pnpm-lock.yaml'], ['.github/workflows/prerelease.yml'], ['packages/shared/src/task.ts']]) {
    assert.ok(Object.values(releaseScope(files)).every(Boolean));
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
