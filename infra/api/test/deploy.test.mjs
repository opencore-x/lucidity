import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../deploy.sh', import.meta.url));
const revision = 'a'.repeat(40);
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'api-deploy-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const release = join(root, 'releases', revision);
  mkdirSync(join(release, 'infra/api'), { recursive: true });
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'api.env'), 'DATABASE_URL=secret-kept-on-host\n');
  writeFileSync(join(root, 'compose.env'), 'API_RELEASE_DIR=previous\n');
  writeFileSync(join(root, 'compose.yaml'), 'previous service config\n');
  const contents = 'new service config\n';
  writeFileSync(join(release, 'infra/api/compose.yaml'), contents);
  writeFileSync(join(release, 'SHA256SUMS'), `${createHash('sha256').update(contents).digest('hex')}  infra/api/compose.yaml\n`);
  const executable = (name, text) => writeFileSync(join(root, 'bin', name), text, { mode: 0o755 });
  executable('flock', '#!/bin/sh\n[ "${FAIL_LOCK:-0}" != 1 ]\n');
  executable('sha256sum', '#!/bin/sh\nexec shasum -a 256 "$@"\n');
  executable('sudo', String.raw`#!/bin/bash
printf '%s\n' "$*" >> "$LUCIDITY_API_ROOT/commands"
[[ "$*" != *" config "* || "$FAIL_CONFIG" != 1 ]] || exit 1
[[ "$*" != *" run "* || "$FAIL_MIGRATION" != 1 ]] || exit 1
if [[ "$*" == *" up "* && "$FAIL_HEALTH" == 1 ]] && grep -q '${revision}' "$LUCIDITY_API_ROOT/compose.env"; then exit 1; fi
exit 0
`);
  return { root, release, run: (env = {}, mode = 'production') => spawnSync('bash', [script, release, mode], {
    env: { ...process.env, ...env, LUCIDITY_API_ROOT: root, PATH: `${join(root, 'bin')}:${process.env.PATH}` }, encoding: 'utf8',
  }), commands: () => existsSync(join(root, 'commands')) ? readFileSync(join(root, 'commands'), 'utf8').trim().split('\n') : [] };
}

test('migration succeeds before the new API starts', t => {
  const f = fixture(t);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const commands = f.commands();
  assert.match(commands[0], /config --quiet$/);
  assert.match(commands[1], /run --rm --no-deps -T --entrypoint node api infra\/api\/migrate.mjs$/);
  assert.match(commands[2], /up -d --wait --wait-timeout 90 api$/);
  assert.equal(readFileSync(join(f.root, 'compose.yaml'), 'utf8'), 'new service config\n');
});

for (const failure of ['FAIL_CONFIG', 'FAIL_MIGRATION']) test(`${failure} never replaces the running API`, t => {
  const f = fixture(t);
  assert.notEqual(f.run({ [failure]: '1' }).status, 0);
  assert.equal(f.commands().length, failure === 'FAIL_CONFIG' ? 1 : 2);
  assert.ok(f.commands().every(command => !command.includes(' up ') && !command.includes(' stop ')));
  assert.equal(readFileSync(join(f.root, 'compose.env'), 'utf8'), 'API_RELEASE_DIR=previous\n');
  assert.equal(readFileSync(join(f.root, 'compose.yaml'), 'utf8'), 'previous service config\n');
});

test('unhealthy replacement restores the previous release and service configuration', t => {
  const f = fixture(t);
  assert.notEqual(f.run({ FAIL_HEALTH: '1' }).status, 0);
  assert.equal(f.commands().filter(command => command.includes(' up ')).length, 2);
  assert.equal(readFileSync(join(f.root, 'compose.env'), 'utf8'), 'API_RELEASE_DIR=previous\n');
  assert.equal(readFileSync(join(f.root, 'compose.yaml'), 'utf8'), 'previous service config\n');
});

test('preflight remains an explicit check without database migrations', t => {
  const f = fixture(t);
  assert.equal(f.run({}, 'preflight').status, 0);
  assert.ok(f.commands().every(command => !command.includes(' run ')));
});

test('checksum failure or an occupied deployment lock never reaches Docker', t => {
  const f = fixture(t);
  assert.notEqual(f.run({ FAIL_LOCK: '1' }).status, 0);
  writeFileSync(join(f.release, 'infra/api/compose.yaml'), 'tampered');
  assert.notEqual(f.run().status, 0);
  assert.deepEqual(f.commands(), []);
});
