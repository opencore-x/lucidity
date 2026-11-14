import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, symlinkSync, existsSync, statSync } from 'node:fs';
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
  assert.throws(() => runSkillsCli(['install', 'both', 'ignored'], root), /Use lucidity skills/);
  assert.equal(existsSync(join(root, '.agents')), false);
});
