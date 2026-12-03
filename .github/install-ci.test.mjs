import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installArgs } from './install-ci.mjs';

test('API installs include root tooling and transitive build dependencies without other apps', () => {
  assert.deepEqual(installArgs(['@lucidity/api']), ['install', '--frozen-lockfile', '--filter=lucidity', '--filter=@lucidity/api...']);
  assert.deepEqual(installArgs(['@lucidity/api', '@lucidity/mobile', '@lucidity/api']).slice(3), ['--filter=@lucidity/api...', '--filter=@lucidity/mobile...']);
  for (const invalid of [[], null, ['*'], ['--ignore-scripts'], ['@lucidity/unknown']]) assert.throws(() => installArgs(invalid));
  const action = readFileSync('.github/actions/verify/action.yml', 'utf8');
  assert.match(action, /CI_PACKAGES: \$\{\{ inputs.packages \}\}/);
  assert.match(action, /run: node .github\/install-ci.mjs/);
  assert.doesNotMatch(action, /run: pnpm install/);
});
