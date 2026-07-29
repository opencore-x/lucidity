import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EXPECTED_CLI_VERSION,
  checkCliVersion,
  parseCliVersion,
  probeCliVersion,
} from './cliVersion.js';

test('parses the CLI --version line', () => {
  const parsed = parseCliVersion('2.1.220 (Claude Code)\n');
  assert.equal(parsed?.version, '2.1.220');
  assert.equal(parsed?.major, 2);
  assert.equal(parsed?.minor, 1);
  assert.equal(parsed?.patch, 220);
  assert.equal(parsed?.raw, '2.1.220 (Claude Code)');
});

test('parses a bare version with no trailing label', () => {
  // The probe anchors on the semver triple so a relabelled CLI can't break the check.
  assert.equal(parseCliVersion('3.0.1')?.version, '3.0.1');
});

test('returns null when there is no version to find', () => {
  assert.equal(parseCliVersion('command not found'), null);
  assert.equal(parseCliVersion(''), null);
});

test('the pinned expected version is itself parseable', () => {
  // Guards against a typo'd bump silently turning every check into drift.
  assert.ok(parseCliVersion(EXPECTED_CLI_VERSION));
});

test('an exact match is ok', () => {
  const check = checkCliVersion(parseCliVersion('2.1.220'), '2.1.220');
  assert.equal(check.status, 'ok');
  assert.match(check.message, /2\.1\.220/);
});

test('patch drift is tolerated — only major/minor matter', () => {
  assert.equal(checkCliVersion(parseCliVersion('2.1.999'), '2.1.220').status, 'ok');
  assert.equal(checkCliVersion(parseCliVersion('2.1.0'), '2.1.220').status, 'ok');
});

test('minor and major drift are reported', () => {
  const minor = checkCliVersion(parseCliVersion('2.2.0'), '2.1.220');
  assert.equal(minor.status, 'drift');
  assert.match(minor.message, /2\.2\.0/);
  assert.match(minor.message, /2\.1\.220/);

  assert.equal(checkCliVersion(parseCliVersion('3.0.0'), '2.1.220').status, 'drift');
});

test('a failed probe is unknown, not drift', () => {
  const check = checkCliVersion(null, '2.1.220');
  assert.equal(check.status, 'unknown');
  assert.equal(check.actual, null);
});

test('probing a missing binary resolves null rather than throwing', async () => {
  assert.equal(await probeCliVersion('lucidity-no-such-binary'), null);
});
