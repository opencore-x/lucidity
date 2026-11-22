import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { localDaemonRequest, localDaemonToolError } from './localDaemon.js';
import { LocalDaemonRequestError } from './localDaemonErrors.js';

const mutationId = '7cc9f235-f13c-42c0-b149-cea52da4899d';
function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-mcp-transport-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = join(directory, 'config.json');
  writeFileSync(config, JSON.stringify({ chatPort: 12345, apiKey: process.env.LUCIDITY_API_KEY ?? 'fixture', apiUrl: 'https://fixture.invalid' }));
  writeFileSync(join(directory, 'chat-token'), 'private-token');
  return config;
}

test('a timed-out plan save reports unknown outcome and can be reconciled without a second mutation', async t => {
  const config = fixture(t);
  let saved = false, calls = 0;
  const request: typeof fetch = async (_url, init) => {
    calls++;
    if (JSON.parse(String(init?.body)).action === 'update-plan') {
      saved = true;
      throw new DOMException('timed out', 'TimeoutError');
    }
    return Response.json({ plan: { revision: saved ? 2 : 1 } });
  };
  await assert.rejects(localDaemonRequest('worktrees', { action: 'update-plan', update: { mutationId } }, config, request), error => {
    assert.ok(error instanceof LocalDaemonRequestError);
    assert.equal(error.details.code, 'LOCAL_TIMEOUT');
    assert.equal(error.details.outcome, 'unknown');
    assert.equal(error.details.operationId, mutationId);
    assert.match(error.message, /get_worktree_plan/);
    assert.match(error.message, /same mutationId/);
    assert.doesNotMatch(error.message, /daemon is unavailable|Start it/);
    assert.equal(localDaemonToolError(error).structuredContent?.error.outcome, 'unknown');
    return true;
  });
  assert.equal(calls, 1, 'A mutation must never be retried automatically');
  assert.deepEqual(await localDaemonRequest('worktrees', { action: 'plan-context' }, config, request), { plan: { revision: 2 } });
  assert.equal(calls, 2);
});

test('refused connection and reset have distinct errors without leaking raw transport details', async t => {
  const config = fixture(t);
  for (const [cause, expected] of [['ECONNREFUSED', 'LOCAL_CONNECTION_REFUSED'], ['ECONNRESET', 'LOCAL_TRANSPORT_ERROR'], ['EPERM', 'LOCAL_ACCESS_DENIED']]) {
    await assert.rejects(localDaemonRequest('worktrees', { action: 'list' }, config, async () => {
      throw new TypeError('private-token in internal URL', { cause: { code: cause } });
    }), error => {
      assert.ok(error instanceof LocalDaemonRequestError);
      assert.equal(error.details.code, expected);
      assert.equal(error.details.outcome, 'read_failed');
      assert.doesNotMatch(error.message, /private-token|Start it|may have completed/);
      return true;
    });
  }
});

test('body timeouts, invalid JSON and server failures keep mutation uncertainty', async t => {
  const config = fixture(t);
  for (const response of [new Response('<html>bad gateway</html>', { status: 502 }), Response.json(null), Response.json({ error: 'failed' }, { status: 500 })]) {
    await assert.rejects(localDaemonRequest('worktrees', { action: 'update-plan', update: { mutationId } }, config, async () => response), error => {
      assert.ok(error instanceof LocalDaemonRequestError);
      assert.equal(error.details.outcome, 'unknown');
      return true;
    });
  }
  await assert.rejects(localDaemonRequest('worktrees', { action: 'update-plan', update: { mutationId } }, config, async () => {
    const response = Response.json({});
    response.json = async () => { throw new DOMException('body expired', 'AbortError'); };
    return response;
  }), error => error instanceof LocalDaemonRequestError && error.details.code === 'LOCAL_TIMEOUT');
  await assert.rejects(localDaemonRequest('worktrees', { action: 'update-plan' }, config,
    async () => Response.json({ error: 'Plan revision conflict' }, { status: 409 })), /Plan revision conflict/);
});

test('uncertain sends preserve their request ID and do not expose message or attachment data', () => {
  const error = new LocalDaemonRequestError('LOCAL_TIMEOUT', 'Timed out.', 'agents',
    { action: 'send', requestId: mutationId, message: 'private prompt' });
  assert.match(error.message, /read_agent_message/);
  assert.equal(error.details.operationId, mutationId);
  assert.doesNotMatch(JSON.stringify(localDaemonToolError(error)), /private prompt/);
});
