import test from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { isAppError } from '../lib/errors.js';
import type { DevicePrincipal } from '../lib/devicePrincipal.js';
import { createAutomationApprovalRouter } from './automationApprovals.js';

const hash = 'a'.repeat(64);
const callers: Record<string, [string, DevicePrincipal['authKind']]> = {
  phone: ['owner', 'clerk'],
  desktop: ['owner', 'credential'],
  computer: ['owner', 'credential'],
  integration: ['owner', 'api-key'],
  stranger: ['other', 'clerk'],
};

function fixture() {
  let now = 0;
  const router = createAutomationApprovalRouter({
    now: () => now,
    async caller(c) {
      const who = c.req.header('x-as')!;
      const [userId, authKind] = callers[who]!;
      return { userId, auth: { principal: who, authKind, legacy: false } };
    },
    isAppCredential: async (_userId, principal) => principal === 'desktop',
  });
  const app = new Hono().route('/', router);
  app.onError((error, c) => c.json({ error: error.message }, isAppError(error) ? error.statusCode : 500));
  const send = async (who: string, path: string, body: unknown = { jobId: 'job', hash }) => {
    const response = await app.request(path, {
      method: 'POST', headers: { 'x-as': who, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as { approved?: boolean } };
  };
  return { send, advance: (ms: number) => { now += ms; } };
}

test('only a signed-in app can approve', async () => {
  const f = fixture();
  for (const who of ['computer', 'integration']) assert.equal((await f.send(who, '/')).status, 403);
  assert.equal((await f.send('computer', '/consume')).body.approved, false);
  for (const who of ['phone', 'desktop']) {
    assert.equal((await f.send(who, '/')).status, 200);
    assert.equal((await f.send('computer', '/consume')).body.approved, true);
  }
});

test('a grant is for one account and exact content, is used once and expires', async () => {
  const f = fixture();
  await f.send('phone', '/');
  assert.equal((await f.send('stranger', '/consume')).body.approved, false);
  assert.equal((await f.send('computer', '/consume', { jobId: 'job', hash: 'b'.repeat(64) })).body.approved, false);
  assert.equal((await f.send('computer', '/consume', { jobId: 'other', hash })).body.approved, false);
  assert.equal((await f.send('computer', '/consume')).body.approved, true);
  assert.equal((await f.send('computer', '/consume')).body.approved, false);
  await f.send('phone', '/');
  f.advance(10 * 60_000);
  assert.equal((await f.send('computer', '/consume')).body.approved, false);
  assert.equal((await f.send('phone', '/', { jobId: 'job', hash: 'nope' })).status, 400);
});
