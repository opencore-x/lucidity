// Opt-in live-provider check. Resets only the explicitly selected local test database.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
const config = JSON.parse(
  readFileSync(join(homedir(), '.lucidity/config.json'), 'utf8'),
);
import { join } from 'node:path';
import { createRequire } from 'node:module';
const { uuidv7 } = createRequire(
  new URL('../../api/package.json', import.meta.url),
)('uuidv7');
import {
  setTestEnv,
  resetDatabase,
  as,
  ALICE,
  BOB,
} from '../../api/src/test/harness.ts';
import { LucidInvocationWorker } from '../src/lucidInvocations.ts';
import { RuntimeStore } from '../src/runtimeStore.ts';
import {
  ClaudeAgentExecutor,
  CodexExecutor,
} from '../../../packages/runtime/src/index.ts';
assert.equal(
  process.env.TEST_DATABASE_URL,
  process.env.LUCID_SMOKE_DATABASE_URL,
  'Set both database variables to the same disposable database URL',
);
const target = new URL(process.env.TEST_DATABASE_URL!);
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname),
  'Smoke tests require a local disposable database.',
);
assert.ok(
  target.pathname.endsWith('/luci259'),
  'Use a disposable database named luci259; its tables will be reset.',
);
assert.ok(
  ['claude', 'codex'].includes(process.env.LUCID_SMOKE_PROVIDER ?? ''),
  'Select LUCID_SMOKE_PROVIDER=claude or codex.',
);
setTestEnv();
const { db } = await import('../../api/src/lib/db.ts');
const { createApp } = await import('../../api/src/app.ts');
const app = createApp().app;
const alice = as(app, ALICE),
  bob = as(app, BOB);
await resetDatabase(db);
const linked = await alice('POST', '/api/connections', { handle: BOB.handle });
await bob('POST', `/api/connections/${linked.body.id}/accept`);
const conversation = await alice('POST', '/api/conversations', {
  handle: BOB.handle,
});
const task = await alice('POST', '/api/tasks', {
  title: 'Synthetic shipping check',
  description: 'There are 7 blue boxes and 5 green boxes.',
});
let currentId = '';
for (const provider of ['claude', 'codex'] as const) {
  if (
    process.env.LUCID_SMOKE_PROVIDER &&
    process.env.LUCID_SMOKE_PROVIDER !== provider
  )
    continue;
  const executor =
    provider === 'claude'
      ? new ClaudeAgentExecutor({ oauthToken: config.oauthToken })
      : new CodexExecutor();
  const dir = mkdtempSync(join(tmpdir(), 'lucid-live-smoke-'));
  const store = new RuntimeStore(join(dir, 'runtime.sqlite'));
  const controller = new AbortController();
  let calls = 0;
  const worker = new LucidInvocationWorker({
    account: () => ({ apiUrl: 'http://isolated.test', apiKey: ALICE.key }),
    store,
    signal: controller.signal,
    executor: {
      name: provider,
      run: async (input) => {
        calls++;
        try {
          const result = await executor.run(input);
          return result;
        } catch (error) {
          console.error(provider, String(error));
          throw error;
        }
      },
    },
    api: () => ({
      pending: async () => {
        const r = await alice('GET', '/api/lucid/invocations?pending=1');
        assert.equal(r.status, 200);
        return r.body;
      },
      act: async (id, body) => {
        assert.equal(id, currentId);
        const r = await alice('POST', `/api/lucid/invocations/${id}`, body);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        return r.body;
      },
    }),
  });
  try {
    for (const kind of ['comment', 'message']) {
      const path =
        kind === 'comment'
          ? `/api/tasks/${task.body.id}/comments`
          : `/api/conversations/${conversation.body.id}/messages`;
      const sent = await alice('POST', path, {
        id: uuidv7(),
        content:
          '@lucid There are 7 blue boxes and 5 green boxes. Reply with the total number of boxes and nothing else.',
        invokeLucid: true,
      });
      assert.equal(sent.status, 201, JSON.stringify(sent.body));
      currentId = sent.body.lucidInvocation.id;
      const before = calls,
        started = Date.now();
      await worker.tick();
      await worker.tick();
      assert.equal(calls, before + 1);
      const thread = await alice('GET', path);
      const reply = thread.body.find(
        (r: any) =>
          r.lucidInvocation?.id === currentId && r.id !== sent.body.id,
      );
      assert.ok(
        reply,
        'No reply was published; inspect the provider failure above.',
      );
      assert.equal(reply.lucidInvocation.status, 'completed');
      assert.match(reply.content, /12/);
      assert.equal(reply.userId ?? reply.senderUserId, ALICE.id);
      console.log(
        JSON.stringify({
          provider,
          kind,
          status: 'passed',
          ms: Date.now() - started,
          reply: reply.content,
          invocations: calls - before,
        }),
      );
    }
  } finally {
    controller.abort();
    await worker.drain();
    await executor.dispose();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
process.exit(0);
