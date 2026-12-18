import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function plan(packages, feature, database = '', apiPackage = false) {
  return execFileSync(process.execPath, ['.github/run-ci.mjs', '--dry-run'], {
    encoding: 'utf8', env: { ...process.env, CI_PACKAGES: JSON.stringify(packages), CI_FEATURE: String(feature), CI_API_PACKAGE: String(apiPackage), TEST_DATABASE_URL: database },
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
  for (const file of ['ci', 'api-package', 'powersync', 'mobile-sync-pilot', 'watch-capture', 'desktop-package']) {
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
  assert.match(release, /needs: \[plan, verify, api, sync, pilot, watch, desktop\]/);
  assert.doesNotMatch(readFileSync('.github/workflows/api-deploy.yml', 'utf8'), /  pull_request:|build-release.sh/);
});


test('prerelease packages the API once while standalone verification keeps its tests', () => {
  assert.equal(plan(['@lucidity/api'], false, '', true), '');
  assert.match(plan(['@lucidity/api'], false), /check-types lint test --filter=@lucidity\/api/);
  const mixed = plan(['@lucidity/api', '@lucidity/mobile'], false, 'postgresql://localhost/test', true);
  assert.match(mixed, /check-types lint test --filter=@lucidity\/mobile --concurrency/);
  assert.match(mixed, /@lucidity\/api\.\.\. build/);
  assert.match(mixed, /task-api.test.mts/);
  assert.doesNotMatch(mixed, /--filter=@lucidity\/api(?: |$)/);
  const feature = plan(['@lucidity/api', '@lucidity/mobile'], true, '', true);
  assert.doesNotMatch(feature, /turbo run test/);
  assert.match(feature, /test:unit/);
  const release = readFileSync('.github/workflows/prerelease.yml', 'utf8');
  assert.match(release, /api_package: \$\{\{ needs.plan.outputs.api == 'true' \}\}/);
  assert.match(readFileSync('.github/workflows/ci.yml', 'utf8'), /api_package:[\s\S]*?default: false/);
  const packaging = readFileSync('infra/api/build-release.sh', 'utf8');
  assert.match(packaging, /pnpm --filter @lucidity\/api\.\.\. build/);
  assert.match(packaging, /pnpm --filter @lucidity\/api --if-present lint/);
  assert.match(packaging, /pnpm --filter @lucidity\/api test/);
});

test('combined releases exercise a fresh installation and registered routing even with separate API packaging', () => {
  const packages = ['@lucidity/desktop', '@lucidity/daemon', '@lucidity/api'];
  for (const split of [true, false]) {
    assert.match(plan(packages, false, '', split), /@lucidity\/daemon exec node .*relay-registration.test.mjs/);
  }
  for (const omitted of packages) {
    assert.doesNotMatch(plan(packages.filter(pkg => pkg !== omitted), false), /relay-registration/);
  }
});
