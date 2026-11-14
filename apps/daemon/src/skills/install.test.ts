import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, symlinkSync, existsSync, statSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, type TestContext } from 'node:test';
import { installSkills, runSkillsCli } from './install.js';
import { installAutomationSkill } from '../automations/skill.js';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-skills-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('installs all bundled skills for both providers and reuses identical files', t => {
  const root = fixture(t), paths = installSkills('both', root);
  assert.equal(paths.length, 6);
  const before = paths.map(path => statSync(path).mtimeMs);
  assert.deepEqual(installSkills('both', root), paths);
  assert.deepEqual(paths.map(path => statSync(path).mtimeMs), before);
  for (const path of paths) assert.match(readFileSync(path, 'utf8'), /^---\nname: lucidity/m);
});

test('single-provider and old automation commands keep their scope', t => {
  const root = fixture(t);
  assert.equal(installSkills('codex', root).length, 3);
  assert.equal(existsSync(join(root, '.claude')), false);
  assert.equal(installAutomationSkill('claude', root).length, 1);
  assert.equal(existsSync(join(root, '.claude/skills/lucidity')), false);
});

test('a customized destination prevents partial installation to either provider', t => {
  const root = fixture(t), directory = join(root, '.claude/skills/lucidity-automations');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'SKILL.md'), 'custom instructions');
  assert.throws(() => installSkills('both', root), /customized skill/);
  assert.equal(existsSync(join(root, '.agents')), false);
  assert.equal(existsSync(join(root, '.claude/skills/lucidity')), false);
  assert.equal(readFileSync(join(directory, 'SKILL.md'), 'utf8'), 'custom instructions');
});

test('repeating an interrupted partial install fills only missing files', t => {
  const root = fixture(t), [existing] = installAutomationSkill('codex', root);
  const before = statSync(existing!).mtimeMs;
  assert.equal(installSkills('both', root).length, 6);
  assert.equal(statSync(existing!).mtimeMs, before);
});

test('a failed write never publishes a truncated skill and retry succeeds', t => {
  const root = fixture(t), original = fs.writeFileSync;
  const failedWrite = t.mock.method(fs, 'writeFileSync', (...[path, data, options]: Parameters<typeof fs.writeFileSync>) => {
    original(path, String(data).slice(0, 12), options);
    throw Object.assign(new Error('simulated disk full'), { code: 'ENOSPC' });
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => installSkills('claude', root), /simulated disk full/);
  } finally {
    failedWrite.mock.restore();
    syncBuiltinESMExports();
  }
  const directory = join(root, '.claude/skills/lucidity');
  assert.deepEqual(fs.readdirSync(directory), []);
  assert.equal(installSkills('claude', root).length, 3);
  assert.match(readFileSync(join(directory, 'SKILL.md'), 'utf8'), /name: lucidity/);
});

test('publishing preserves a destination created after preflight', t => {
  const root = fixture(t), original = fs.linkSync;
  const concurrentWrite = t.mock.method(fs, 'linkSync', (...[source, target]: Parameters<typeof fs.linkSync>) => {
    writeFileSync(target, 'concurrent custom skill', { flag: 'wx' });
    return original(source, target);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => installSkills('claude', root), { code: 'EEXIST' });
  } finally {
    concurrentWrite.mock.restore();
    syncBuiltinESMExports();
  }
  const directory = join(root, '.claude/skills/lucidity');
  assert.deepEqual(fs.readdirSync(directory), ['SKILL.md']);
  assert.equal(readFileSync(join(directory, 'SKILL.md'), 'utf8'), 'concurrent custom skill');
});

test('refuses new writes through a symlinked provider directory', t => {
  const root = fixture(t), outside = fixture(t);
  symlinkSync(outside, join(root, '.claude'), 'dir');
  assert.throws(() => installSkills('both', root), /real directory/);
  assert.equal(existsSync(join(root, '.agents')), false);
  assert.equal(existsSync(join(outside, 'skills')), false);
});

test('preserves an identical skill linked from the repository', t => {
  const root = fixture(t), source = fixture(t);
  installSkills('codex', source);
  symlinkSync(join(source, '.agents'), join(root, '.agents'), 'dir');
  assert.equal(installSkills('codex', root).length, 3);
});

test('dangling skill links fail preflight without creating other skills', t => {
  const root = fixture(t), directory = join(root, '.claude/skills/lucidity');
  mkdirSync(directory, { recursive: true });
  symlinkSync(join(root, 'missing'), join(directory, 'SKILL.md'));
  assert.throws(() => installSkills('both', root), /ENOENT/);
  assert.equal(existsSync(join(root, '.agents')), false);
});

test('invalid clients and extra arguments fail before any installation', t => {
  const root = fixture(t);
  assert.throws(() => installSkills('typo', root), /Use lucidity skills/);
  assert.throws(() => installAutomationSkill('typo', root), {
    message: 'Use lucidity automations install-skill [claude|codex|both] from your project directory.',
  });
  assert.throws(() => runSkillsCli(['install', 'both', 'ignored'], root), /Use lucidity skills/);
  assert.equal(existsSync(join(root, '.agents')), false);
});
