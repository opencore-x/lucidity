import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentModelOption } from '@lucidity/shared';
import { ModelCatalog } from './modelCatalog.js';

const model = (id: string): AgentModelOption => ({ id, label: id, efforts: ['high'] });
const deferred = <T>() => { let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test('the first read waits for the provider, later reads are served from memory', async () => {
  const catalog = new ModelCatalog();
  let calls = 0;
  const fetch = async () => { calls++; return [model('a')]; };
  assert.deepEqual((await catalog.get('claude:current', fetch)).map(m => m.id), ['a']);
  assert.deepEqual((await catalog.get('claude:current', fetch)).map(m => m.id), ['a']);
  assert.equal(calls, 1);
  assert.equal(catalog.snapshot('claude:current')!.stale, false);
});

test('a stale copy is returned at once while one background refresh replaces it', async () => {
  let time = 0;
  const catalog = new ModelCatalog({ freshMs: 1000, now: () => time });
  await catalog.get('k', async () => [model('old')]);
  time = 5000;
  const slow = deferred<AgentModelOption[]>();
  let calls = 0;
  const fetch = () => { calls++; return slow.promise; };
  assert.deepEqual((await catalog.get('k', fetch)).map(m => m.id), ['old']);
  assert.deepEqual((await catalog.get('k', fetch)).map(m => m.id), ['old']);
  assert.equal(calls, 1, 'concurrent reads share one provider query');
  assert.equal(catalog.snapshot('k')!.stale, true);
  slow.resolve([model('new')]);
  await catalog.refresh('k', fetch);
  assert.deepEqual((await catalog.get('k', fetch)).map(m => m.id), ['new']);
});

test('a failed refresh keeps the last good copy and is not retried for a while', async () => {
  let time = 0;
  const catalog = new ModelCatalog({ freshMs: 1000, now: () => time });
  await catalog.get('k', async () => [model('good')]);
  time = 5000;
  let calls = 0;
  const failing = async () => { calls++; throw new Error('Claude model discovery timed out.'); };
  assert.deepEqual((await catalog.get('k', failing)).map(m => m.id), ['good']);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(catalog.snapshot('k')!.error, 'Claude model discovery timed out.');
  assert.deepEqual((await catalog.get('k', failing)).map(m => m.id), ['good']);
  assert.equal(calls, 1);
  time = 40_000;
  await catalog.get('k', failing);
  assert.equal(calls, 2);
});

test('a key that never loaded reports the failure', async () => {
  const catalog = new ModelCatalog();
  await assert.rejects(catalog.get('k', async () => { throw new Error('login needed'); }), /login needed/);
  await assert.rejects(catalog.get('k', async () => []), /no models/);
});

test('the catalog survives a restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-models-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'nested', 'models.json');
  await new ModelCatalog({ file }).get('codex:current', async () => [model('gpt-x')]);
  const restarted = new ModelCatalog({ file });
  assert.deepEqual(restarted.snapshot('codex:current')!.models.map(m => m.id), ['gpt-x']);
  let calls = 0;
  assert.deepEqual((await restarted.get('codex:current', async () => { calls++; return [model('gpt-y')]; })).map(m => m.id), ['gpt-x']);
  assert.equal(calls, 0, 'a fresh saved copy needs no provider query');
});

test('new Claude runtimes refresh old aliases without dropping other providers or sharing catalogs across accounts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-model-runtime-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'models.json');
  const cached = new ModelCatalog({ file, now: () => 0 });
  const sonnet = (minor: number) => ({ ...model('sonnet'), label: `Sonnet 5.${minor}`, resolvedId: `claude-sonnet-5-${minor}` });
  for (const account of ['current', 'work']) await cached.get(cached.key('claude', account), async () => [sonnet(5)]);
  await cached.get(cached.key('codex', 'current'), async () => [model('gpt-x')]);

  const options = { file, now: () => 1, runtimeVersions: { claude: '0.3.357' } };
  const updated = new ModelCatalog(options);
  const current = updated.key('claude', 'current'), work = updated.key('claude', 'work');
  assert.equal(updated.snapshot(current), undefined);
  assert.equal(updated.snapshot(work), undefined);
  assert.equal(updated.snapshot(updated.key('codex', 'current'))?.models[0]?.id, 'gpt-x');
  assert.deepEqual(await updated.get(current, async () => [sonnet(6)]), [sonnet(6)]);
  assert.deepEqual(await updated.get(work, async () => [sonnet(5)]), [sonnet(5)]);

  const restarted = new ModelCatalog(options);
  assert.deepEqual(await restarted.get(current, async () => assert.fail('current SDK cache should be fresh')), [sonnet(6)]);
  assert.deepEqual(await restarted.get(work, async () => assert.fail('work account cache should be fresh')), [sonnet(5)]);
  const rollback = new ModelCatalog({ ...options, runtimeVersions: { claude: '0.3.346' } });
  assert.equal(rollback.snapshot(rollback.key('claude', 'current')), undefined);
});
