import test from 'node:test';
import assert from 'node:assert/strict';
import { RepositoryRequestService } from './repositoryRequestService.js';

const id = '01900000-0000-7000-8000-0000000000a1';
test('request actions are strict, authenticated, and limited to the repository inbox API', async () => {
  const calls: { path: string; body: unknown }[] = [];
  const service = new RepositoryRequestService({ apiUrl: 'https://api.example.test', session: () => ({ accountId: 'owner', credential: 'secret' }),
    fetch: async (url, options) => {
      assert.equal(options?.redirect, 'error');
      assert.equal((options?.headers as Record<string, string>).Authorization, 'Bearer secret');
      calls.push({ path: String(url), body: options?.body ? JSON.parse(String(options.body)) : undefined });
      return new Response(null, { status: 204 });
    } });
  const prompt = '  Keep this exact prompt\n';
  await service.act({ action: 'send', input: { id, destinationId: id, prompt } });
  assert.deepEqual(calls, [{ path: 'https://api.example.test/api/agent-requests', body: { id, destinationId: id, prompt } }]);
  await assert.rejects(service.act({ action: 'send', input: { id, destinationId: id, prompt, senderId: id } }));
  await assert.rejects(service.act({ action: 'close', id: '../../devices' }));
  await assert.rejects(service.act({ action: 'approve', id, input: { digest: 'a'.repeat(64), target: { mode: 'worktree', expectedBranch: 'dev', conversationRevision: '0' } } }));
  assert.equal(calls.length, 1);
});

test('inbox responses are discarded when authentication changes while reading the body', async () => {
  let session: { accountId: string; credential: string } | undefined = { accountId: 'owner', credential: 'secret' };
  const service = new RepositoryRequestService({ apiUrl: 'https://api.example.test', session: () => session, fetch: async () => {
    const response = Response.json({ requests: [], destinations: [], projects: [] });
    const read = response.json.bind(response);
    response.json = async () => { session = undefined; return read(); };
    return response;
  } });
  await assert.rejects(service.inbox(), /account changed/);
  await assert.rejects(service.inbox(), /Sign in/);
});

test('plain-text and malformed responses show actionable errors instead of JSON parser output', async () => {
  for (const [status, body, expected] of [
    [404, '404 Not Found', /not available on this server yet/],
    [502, '<html>Bad gateway</html>', /Try again in a moment/],
    [401, 'Unauthorized', /Sign in again/],
    [200, '404 Not Found', /unreadable response/],
    [200, '{"requests":null}', /compatible Lucidity app and API/],
  ] as const) {
    const service = new RepositoryRequestService({ apiUrl: 'https://api.example.test',
      session: () => ({ accountId: 'owner', credential: 'secret' }),
      fetch: async () => new Response(body, { status }),
    });
    await assert.rejects(service.inbox(), expected);
  }
});

test('request conflicts retain their useful server message', async () => {
  const service = new RepositoryRequestService({ apiUrl: 'https://api.example.test',
    session: () => ({ accountId: 'owner', credential: 'secret' }),
    fetch: async () => Response.json({ error: 'This request has already been handled.' }, { status: 409 }),
  });
  await assert.rejects(service.act({ action: 'close', id }), /already been handled/);
});

test('screenshot sends and private reads retain captions and reject stale account responses', async () => {
  const image = { mediaType: 'image/png', dataBase64: 'c2NyZWVu', name: 'screen.png', caption: 'Original screen' };
  let session = { accountId: 'owner', credential: 'secret' }, changeAccount = false;
  const service = new RepositoryRequestService({ apiUrl: 'https://api.example.test', session: () => session,
    fetch: async (url, options) => {
      if (options?.method === 'POST') {
        assert.deepEqual(JSON.parse(String(options.body)).images, [image]);
        return new Response(null, { status: 204 });
      }
      assert.equal(String(url), `https://api.example.test/api/agent-requests/${id}/images`);
      if (changeAccount) session = { accountId: 'other', credential: 'changed' };
      return Response.json([image]);
    } });
  await service.act({ action: 'send', input: { id, destinationId: id, prompt: 'Review', images: [image] } });
  assert.deepEqual(await service.images({ id }), [image]);
  await assert.rejects(service.images({ id: '../../another-account' }));
  changeAccount = true;
  await assert.rejects(service.images({ id }), /account changed/);
});
