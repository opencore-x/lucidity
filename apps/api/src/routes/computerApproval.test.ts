import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import computerApprovalRouter from './computerApproval.js';

const originalKey = process.env.CLERK_PUBLISHABLE_KEY;
before(() => {
  process.env.CLERK_PUBLISHABLE_KEY =
    'pk_test_' + Buffer.from('example.clerk.accounts.dev$').toString('base64');
});
after(() => {
  if (originalKey === undefined) delete process.env.CLERK_PUBLISHABLE_KEY;
  else process.env.CLERK_PUBLISHABLE_KEY = originalKey;
});
const app = new Hono().route('/connect-computer', computerApprovalRouter);

it('moves old API-host approval links to the public domain without caching', async () => {
  const response = await app.request(
    'https://api.lucidity.my/connect-computer',
  );
  assert.equal(response.status, 307);
  assert.equal(
    response.headers.get('Location'),
    'https://lucidity.my/connect-computer',
  );
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
});

it('serves public and local approval pages without a redirect loop', async () => {
  for (const origin of ['https://lucidity.my', 'http://localhost:3001']) {
    const response = await app.request(origin + '/connect-computer');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Location'), null);
    assert.match(await response.text(), /Clerk\.mountSignIn/);
  }
});
