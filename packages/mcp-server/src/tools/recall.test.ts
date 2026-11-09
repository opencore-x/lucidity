import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recallRequest, registerRecallTools } from './recall.js';

test('recall requests stay local and reject pairing changes before and after a response', async () => {
  const root = mkdtempSync(join(tmpdir(), 'recall-mcp-'));
  const prior = { ...process.env };
  const path = join(root, 'config.json');
  const config = { apiKey: 'fixture', apiUrl: 'https://fixture.invalid', chatPort: 4849 };
  try {
    writeFileSync(path, JSON.stringify(config)); writeFileSync(join(root, 'chat-token'), 'token');
    Object.assign(process.env, { LUCIDITY_RECALL_CONFIG_PATH: path, LUCIDITY_API_KEY: config.apiKey, LUCIDITY_API_URL: config.apiUrl });
    let calls = 0;
    const request = (async (url: any, input: any) => {
      calls++; assert.equal(url, 'http://127.0.0.1:4849/recall'); assert.equal(input.redirect, 'error');
      assert.equal(input.headers.Authorization, 'Bearer token');
      assert.match(input.headers['X-Lucidity-Account'], /^[a-f0-9]{64}$/);
      return Response.json({ hits: [] });
    }) as typeof fetch;
    assert.deepEqual(await recallRequest({ action: 'search' }, request), { hits: [] });
    writeFileSync(path, JSON.stringify({ ...config, apiKey: 'other' }));
    await assert.rejects(recallRequest({}, request), /another account/); assert.equal(calls, 1);
    writeFileSync(path, JSON.stringify(config));
    await assert.rejects(recallRequest({}, (async () => {
      writeFileSync(path, JSON.stringify({ ...config, apiKey: 'other' }));
      return Response.json({ secret: 'discard' });
    }) as typeof fetch), /another account/);
    delete process.env.LUCIDITY_RECALL_CONFIG_PATH;
    await assert.rejects(recallRequest({}, request), /not enabled/);
  } finally {
    for (const key of ['LUCIDITY_RECALL_CONFIG_PATH', 'LUCIDITY_API_KEY', 'LUCIDITY_API_URL']) {
      if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key];
    }
    rmSync(root, { recursive: true, force: true });
  }
});

test('both recall tools are read-only and reject unbounded requests', () => {
  const definitions = new Map<string, any[]>();
  registerRecallTools({ tool: (name: string, ...args: any[]) => definitions.set(name, args) } as any);
  assert.deepEqual([...definitions.keys()], ['search_personal_context', 'recall_project', 'search_conversations', 'read_recall_source']);
  for (const args of definitions.values()) assert.equal(args[2].readOnlyHint, true);
  const search = definitions.get('search_conversations')![1];
  assert.equal(search.limit.safeParse(500).success, false);
  assert.equal(search.query.safeParse('').success, false);
});

test('recall uses the default local port when omitted and validates explicit ports', async t => {
  const root = mkdtempSync(join(tmpdir(), 'recall-port-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'config.json');
  const config = { apiKey: 'fixture', apiUrl: 'https://fixture.invalid' };
  const env = { LUCIDITY_RECALL_CONFIG_PATH: path, LUCIDITY_API_KEY: config.apiKey, LUCIDITY_API_URL: config.apiUrl };
  for (const [key, value] of Object.entries(env)) {
    const prior = process.env[key];
    process.env[key] = value;
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
  }
  writeFileSync(join(root, 'chat-token'), 'token');
  const urls: string[] = [];
  const request: typeof fetch = async url => {
    urls.push(String(url));
    return Response.json({ hits: [] });
  };
  writeFileSync(path, JSON.stringify(config));
  await recallRequest({ action: 'search' }, request);
  writeFileSync(path, JSON.stringify({ ...config, chatPort: 12345 }));
  await recallRequest({ action: 'search' }, request);
  assert.deepEqual(urls, ['http://127.0.0.1:4849/recall', 'http://127.0.0.1:12345/recall']);
  for (const chatPort of [0, -1, 65536, 1.5, '4849', 'https://other.test']) {
    writeFileSync(path, JSON.stringify({ ...config, chatPort }));
    await assert.rejects(recallRequest({}, request), /Invalid local Lucidity port/);
  }
  assert.equal(urls.length, 2, 'invalid ports never make a request');
});
