import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as shared from '@lucidity/shared';
import { z } from 'zod';
import ts from 'typescript';

class ApiError extends Error {
  constructor(readonly status: number) { super(`API Error: ${status}`); }
}

function setup(identity: () => Promise<{ available: boolean }>) {
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  let identityChecks = 0;
  const mocks: Record<string, unknown> = {
    '@/lib/recurrenceDisplay': { deviceTimeZone: () => 'Asia/Kolkata' },
    '@lucidity/shared': shared,
    zod: { z },
    './lucid': { lucidApi: { identity: () => { identityChecks++; return identity(); } } },
    './client': {
      ApiError,
      apiClient: async (path: string, options: RequestInit) => {
        const body = JSON.parse(options.body as string);
        requests.push({ path, body });
        return body;
      },
    },
  };
  const output = ts.transpileModule(readFileSync(new URL('../api/social.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(output, { exports, require: (name: string) => {
    if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`);
    return mocks[name];
  } });
  return { api: (exports as typeof import('../api/social')).conversationsApi, requests, identityChecks: () => identityChecks };
}

test('a typed Lucid mention checks availability before sending with its stable retry identity', async () => {
  let resolve!: (value: { available: boolean }) => void;
  const f = setup(() => new Promise(r => { resolve = r; }));
  const sent = f.api.send('thread', '@lucid are you here', 'message', 'reply');
  assert.equal(f.requests.length, 0);
  resolve({ available: true });
  await sent;
  assert.deepEqual(f.requests, [{ path: '/api/conversations/thread/messages', body: {
    id: 'message', content: '@lucid are you here', replyToId: 'reply', invocationTimeZone: 'Asia/Kolkata', invokeLucid: true,
  } }]);
});

test('a server without Lucid rejects before posting so the composer can retain its draft', async () => {
  const f = setup(async () => { throw new ApiError(404); });
  await assert.rejects(f.api.send('thread', '@lucid are you here', 'message'), /Lucid is not available in chat yet.*not been sent/);
  assert.equal(f.requests.length, 0);
});

test('authentication and network failures also prevent posting the request', async () => {
  for (const error of [new ApiError(401), new ApiError(500), new Error('offline')]) {
    const f = setup(async () => { throw error; });
    await assert.rejects(f.api.send('thread', '@lucid help', 'message'), e => e === error);
    assert.equal(f.requests.length, 0);
  }
});

test('ordinary messages and quoted mentions send without depending on Lucid availability', async () => {
  const f = setup(async () => { throw new ApiError(404); });
  for (const text of ['hello', '> @lucid help', '`@lucid`', '@lucidity', 'me@lucid.com'])
    await f.api.send('thread', text);
  assert.equal(f.identityChecks(), 0);
  assert.equal(f.requests.length, 5);
  assert.ok(f.requests.every(request => request.body.invokeLucid === false));
});

test('a legacy human handle remains an ordinary message', async () => {
  const f = setup(async () => ({ available: false }));
  await f.api.send('thread', '@lucid hello', 'message');
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0]!.body.invokeLucid, false);
});
