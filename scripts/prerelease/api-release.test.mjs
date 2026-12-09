import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { declaredRelease, declarations, describe, evaluate, schemaChanges, wireFiles } from './api-release.mjs';

const script = fileURLToPath(new URL('./api-release.mjs', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
const S = 'packages/shared/src/', R = 'apps/api/src/room/';
const room = `import { CommandSchema, type Ignored } from '@lucidity/shared';\n`;
const tree = (extra = {}) => new Map(Object.entries({
  [`${R}index.ts`]: room,
  [`${S}commands.ts`]: `import { Part } from './part.js';\nexport const CommandSchema = z.object({ part: Part });\n`,
  [`${S}part.ts`]: `export const Part = z.string();\n`,
  [`${S}unrelated.ts`]: `export const Other = 1;\n`,
  ...extra,
}));

test('the relay\'s imports lead to the shared files it validates, and what they import', () => {
  const { files, unresolved } = wireFiles(tree());
  assert.deepEqual([...files].sort(), [`${S}commands.ts`, `${S}part.ts`]);
  assert.deepEqual(unresolved, []);
  assert.deepEqual(wireFiles(tree({ [`${R}index.ts`]: `import { Gone } from '@lucidity/shared';\n` })).unresolved, ['Gone']);
});

test('comments, imports and layout never count as a schema change', () => {
  const before = tree();
  const after = tree({
    [`${S}commands.ts`]: `import { Part } from './part.js';\nimport { z } from 'zod';\n\n// Documented now.\n/** More notes. */\nexport const CommandSchema = z.object({\n  part: Part, // the part\n});\n`,
  });
  assert.deepEqual(schemaChanges(before, after), []);
});

test('a changed, added or removed schema is reported by name, and files outside the relay are ignored', () => {
  const before = tree();
  assert.deepEqual(schemaChanges(before, tree({ [`${S}part.ts`]: `export const Part = z.string().max(5);\n` })),
    [{ file: 'part.ts', names: ['Part'] }]);
  assert.deepEqual(schemaChanges(before, tree({ [`${S}part.ts`]: `export const Part = z.string();\nexport const Extra = z.number();\n` })),
    [{ file: 'part.ts', names: ['Extra'] }]);
  const removed = tree(); removed.delete(`${S}part.ts`);
  removed.set(`${S}commands.ts`, `export const CommandSchema = z.object({});\n`);
  assert.deepEqual(schemaChanges(before, removed).map(({ file }) => file), ['commands.ts', 'part.ts']);
  assert.deepEqual(schemaChanges(before, tree({ [`${S}unrelated.ts`]: `export const Other = 2;\n` })), []);
  assert.deepEqual(schemaChanges(before, tree({ [`${S}part.ts`]: `const limit = 5;\nexport const Part = z.string();\n` })),
    [{ file: 'part.ts', names: ['(helpers)'] }]);
  assert.equal(declarations('export type A = 1;\nexport { B } from "./b.js";\n').size, 2);
});

test('the PR description declares whether an API release is needed', () => {
  for (const [body, expected] of [
    ['API release: needed', 'needed'], ['API release: not needed', 'not needed'],
    ['Intro.\n\n- API release: **Needed**\n', 'needed'], ['api release:   NOT NEEDED  ', 'not needed'],
    ['API release: maybe', null], ['The API release: needed soon', null], ['', null], [undefined, null],
  ]) assert.equal(declaredRelease(body), expected, String(body));
});

test('a schema change without the line is missing, with it or without a schema change it is fine', () => {
  const changes = [{ file: 'part.ts', names: ['Part'] }];
  assert.equal(evaluate(changes, 'No line here').missing, true);
  assert.equal(evaluate(changes, 'API release: not needed').missing, false);
  assert.equal(evaluate([], '').missing, false);
  assert.match(describe(evaluate(changes, '')), /part\.ts: Part\nAdd a line "API release: needed"/);
  assert.match(describe(evaluate([{ file: 'a.ts', names: Array.from({ length: 12 }, (_, i) => `N${i}`) }], 'API release: needed')), /N7 and 4 more\nAPI release: needed\./);
  assert.equal(describe(evaluate([], '')), 'No change to the schemas the relay validates.');
});

test('this repository\'s own relay imports all resolve to shared files', () => {
  const files = new Map();
  for (const directory of [S, R]) {
    for (const entry of readdirSync(join(root, directory), { recursive: true })) {
      if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) files.set(`${directory}${entry}`, readFileSync(join(root, directory, entry), 'utf8'));
    }
  }
  const { files: wire, unresolved } = wireFiles(files);
  assert.deepEqual(unresolved, [], 'a room import with no definer means the matching rules need updating');
  for (const expected of ['schemas/harness.ts', 'providerAccounts.ts', 'computer.ts']) assert.ok(wire.has(`${S}${expected}`), expected);
});

test('the command line compares a PR with its merge base and only fails when required', () => {
  const dir = mkdtempSync(join(tmpdir(), 'api-release-'));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  const git = (...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim();
  const write = (files) => { for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); } };
  try {
    git('init', '-q', '-b', 'main');
    write(Object.fromEntries([...tree()].map(([path, text]) => [path, text])));
    git('add', '-A'); git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    git('switch', '-qc', 'feature');
    write({ [`${S}part.ts`]: `export const Part = z.string().max(5);\n` });
    git('commit', '-qam', 'change');
    const head = git('rev-parse', 'HEAD');
    git('switch', '-q', 'main');
    write({ 'other.txt': 'main moved on' });
    git('add', '-A'); git('commit', '-qm', 'main moves');
    const tip = git('rev-parse', 'HEAD');
    const run = (flag, body) => spawnSync('node', [script, flag], { cwd: dir, env: { ...env, BASE_SHA: tip, HEAD_SHA: head, PR_BODY: body }, encoding: 'utf8' });
    const advisory = run('--advisory', '');
    assert.equal(advisory.status, 0);
    assert.match(advisory.stdout, /part\.ts: Part/);
    assert.match(advisory.stdout, /::warning title=API release line missing::/);
    const required = run('--require', '');
    assert.equal(required.status, 1);
    assert.match(required.stdout, /::error title=API release line missing::/);
    const declared = run('--require', 'API release: not needed');
    assert.equal(declared.status, 0);
    assert.match(declared.stdout, /API release: not needed\./);
    writeFileSync(join(dir, 'body.md'), 'Notes.\n\nAPI release: needed\n');
    const fromFile = spawnSync('node', [script, '--require', '--body-file', join(dir, 'body.md')], { cwd: dir, env: { ...env, BASE_SHA: tip, HEAD_SHA: head, PR_BODY: '' }, encoding: 'utf8' });
    assert.equal(fromFile.status, 0);
    assert.match(fromFile.stdout, /API release: needed\./);
    assert.equal(spawnSync('node', [script], { cwd: dir, env: { ...env, BASE_SHA: 'main', HEAD_SHA: head }, encoding: 'utf8' }).status, 1);
    assert.notEqual(base, tip);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
