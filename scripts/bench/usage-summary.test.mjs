import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { summarize } from './usage-summary.mjs';

const record = {
  runId: 'parent', requestId: 'r1', provider: 'codex', model: 'model',
  inputTokens: 1000, cachedInputTokens: 600, cacheWriteInputTokens: 100,
  outputTokens: 200, reasoningOutputTokens: 150,
};
const counts = {
  requestCount: 1, inputTokens: 1000, cachedInputTokens: 600, cacheWriteInputTokens: 100,
  outputTokens: 200, reasoningOutputTokens: 150, ordinaryInputTokens: 300, totalTokens: 1200,
};
const cli = (input, args = []) => spawnSync(process.execPath,
  [fileURLToPath(new URL('./usage-summary.mjs', import.meta.url)), ...args], { input, encoding: 'utf8' });

test('counts cached input and reasoning once, aggregates and sorts groups without mutation', () => {
  const records = Object.freeze([Object.freeze(record), Object.freeze({ ...record, runId: 'child' })]);
  const result = summarize(records);
  assert.deepEqual(result.totals, Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v * 2])));
  assert.deepEqual(result.groups.map((g) => g.runId), ['child', 'parent']);
  assert.deepEqual(result.groups[1], { runId: 'parent', provider: 'codex', model: 'model', ...counts });
  assert.deepEqual(summarize([...records].reverse()), result);
});

test('deduplicates reordered records, ignoring extras, and rejects conflicting counts or model', () => {
  const reordered = Object.fromEntries(Object.entries({ ...record, extra: true }).reverse());
  assert.deepEqual(summarize([record, reordered]).totals, counts);
  for (const change of [{ model: 'other' }, { inputTokens: 1001 }]) {
    assert.throws(() => summarize([record, { ...record, ...change }]), /Conflicting duplicate/);
  }
  assert.equal(summarize([record, { ...record, provider: 'other' }]).totals.requestCount, 2);
});

test('rejects malformed records and impossible counts', () => {
  for (const records of [null, {}, [null], [[]], [1]]) assert.throws(() => summarize(records));
  for (const key of ['runId', 'requestId', 'provider', 'model']) {
    for (const value of ['', ' ', 1, null]) assert.throws(() => summarize([{ ...record, [key]: value }]));
  }
  for (const key of ['inputTokens', 'cachedInputTokens', 'cacheWriteInputTokens', 'outputTokens', 'reasoningOutputTokens']) {
    for (const value of [undefined, -1, 0.1, '1', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => summarize([{ ...record, [key]: value }]));
    }
  }
  assert.throws(() => summarize([{ ...record, cachedInputTokens: 901 }]), /exceed input/);
  assert.throws(() => summarize([{ ...record, reasoningOutputTokens: 201 }]), /exceed output/);
});

test('rejects derived and aggregate integer overflow', () => {
  assert.throws(() => summarize([{ ...record, inputTokens: Number.MAX_SAFE_INTEGER }]), /safe integer/);
  const large = { ...record, inputTokens: 2 ** 52, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 };
  assert.throws(() => summarize([large, { ...large, requestId: 'r2' }]), /safe integer/);
});

test('CLI accepts stdin, dash and file, ignores blanks and reports physical malformed line', () => {
  const input = `\n${JSON.stringify(record)}\n \n`;
  const dir = mkdtempSync(join(tmpdir(), 'usage-summary-'));
  try {
    const file = join(dir, 'requests.jsonl');
    writeFileSync(file, input);
    for (const args of [[], ['-'], [file]]) {
      const result = cli(input, args);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, `${JSON.stringify(summarize([record]))}\n`);
    }
    assert.notEqual(cli('', [join(dir, 'missing')]).status, 0);
  } finally {
    rmSync(dir, { recursive: true });
  }
  const invalid = cli(`${input}{oops`);
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /line 4/);
  assert.notEqual(cli(JSON.stringify({ ...record, inputTokens: -1 })).status, 0);
});

test('empty input returns zero counts and importing has no CLI side effects', () => {
  assert.deepEqual(summarize([]), {
    totals: Object.fromEntries(Object.keys(counts).map((k) => [k, 0])), groups: [],
  });
  assert.deepEqual(JSON.parse(cli('\n \n').stdout), summarize([]));
  const imported = spawnSync(process.execPath, ['--input-type=module', '-e',
    `await import(${JSON.stringify(new URL('./usage-summary.mjs', import.meta.url).href)})`], { encoding: 'utf8' });
  assert.equal(imported.status, 0, imported.stderr);
  assert.equal(imported.stdout, '');
});
