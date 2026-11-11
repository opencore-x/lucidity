import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function plan(packages, feature, database = '') {
  return execFileSync(process.execPath, ['.github/run-ci.mjs', '--dry-run'], {
    encoding: 'utf8', env: { ...process.env, CI_PACKAGES: JSON.stringify(packages), CI_FEATURE: String(feature), TEST_DATABASE_URL: database },
  });
}
test('local mobile feature checks run focused units without selecting every Turbo package', () => {
  const output = plan(['@lucidity/mobile'], true);
  assert.match(output, /check-types lint --filter=@lucidity\/mobile/);
  assert.match(output, /@lucidity\/mobile test:unit/);
  assert.doesNotMatch(output, /turbo run test|test:sync|task-api/);
});
test('local feature checks retain API units and promotion retains integration checks', () => {
  const feature = plan(['@lucidity/api', '@lucidity/mobile'], true);
  assert.match(feature, /turbo run test --filter=@lucidity\/api --concurrency=2\n/);
  assert.match(feature, /@lucidity\/mobile test:unit/);
  const promotion = plan(['@lucidity/api', '@lucidity/mobile'], false, 'postgresql://localhost/test');
  assert.match(promotion, /check-types lint test/);
  assert.match(promotion, /--concurrency=2\n/);
  assert.match(promotion, /task-api.test.mts/);
  assert.doesNotMatch(promotion, /test:unit/);
});
test('dev runs no automatic CI; promotion retains package and native gates', () => {
  for (const file of ['ci', 'api-package', 'powersync', 'mobile-sync-pilot', 'watch-capture', 'code-keyboard', 'desktop-package']) {
    const workflow = readFileSync(`.github/workflows/${file}.yml`, 'utf8');
    assert.match(workflow, /  workflow_call:/);
    assert.match(workflow, /  workflow_dispatch:/);
    assert.doesNotMatch(workflow, /  pull_request:|  push:/);
  }
  const release = readFileSync('.github/workflows/prerelease.yml', 'utf8');
  assert.match(release, /pull_request:\n    branches: \[main\]/);
  assert.match(release, /ready_for_review/);
  assert.doesNotMatch(release, /    paths:|    paths-ignore:/);
  assert.match(release, /name: Prerelease approval\n    if: always\(\)/);
  assert.match(release, /uses: \.\/\.github\/workflows\/ci.yml/);
  assert.match(release, /desktop:\n    needs: plan\n    if: needs.plan.outputs.desktop == 'true'\n    uses: \.\/\.github\/workflows\/desktop-package.yml/);
  assert.match(release, /needs: \[plan, verify, api, sync, pilot, watch, keyboard, desktop\]/);
  assert.doesNotMatch(readFileSync('.github/workflows/api-deploy.yml', 'utf8'), /  pull_request:|build-release.sh/);
});
