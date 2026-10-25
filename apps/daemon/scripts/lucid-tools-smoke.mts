// Opt-in real-provider check against synthetic users in a disposable local database.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTestEnv, resetDatabase, as, ALICE, BOB } from '../../api/src/test/harness.ts';
import { LucidInvocationWorker } from '../src/lucidInvocations.ts';
import { RuntimeStore } from '../src/runtimeStore.ts';
import { CodexExecutor, ClaudeAgentExecutor } from '../../../packages/runtime/src/index.ts';

const target = new URL(process.env.TEST_DATABASE_URL!);
assert.equal(process.env.TEST_DATABASE_URL, process.env.LUCID_SMOKE_DATABASE_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(target.hostname));
assert.equal(target.pathname, '/luci_tools', 'Only the disposable luci_tools database may be reset.');
const provider = process.env.LUCID_SMOKE_PROVIDER ?? 'codex';
assert.ok(['codex', 'claude'].includes(provider));
setTestEnv();
const { db } = await import('../../api/src/lib/db.ts');
const { createApp } = await import('../../api/src/app.ts');
const { projectMembers } = await import('../../../packages/db/src/index.ts');
const apiRequire = createRequire(new URL('../../api/package.json', import.meta.url));
const { uuidv7 } = apiRequire('uuidv7');
const { serve } = apiRequire('@hono/node-server');
const app = createApp().app;
await resetDatabase(db);
const alice = as(app, ALICE), bob = as(app, BOB);
const connection = await alice('POST', '/api/connections', { handle: BOB.handle });
await bob('POST', `/api/connections/${connection.body.id}/accept`);
const conversation = (await alice('POST', '/api/conversations', { handle: BOB.handle })).body;
const project = (await alice('POST', '/api/projects', { name: 'Synthetic MCP work', key: 'SMK' })).body;
await db.insert(projectMembers).values({ id: uuidv7(), projectId: project.id, userId: BOB.id, access: 'edit' });
const task = (await alice('POST', '/api/tasks', { title: 'Synthetic launch checklist', projectId: project.id, assigneeId: BOB.id })).body;
const obsolete = (await alice('POST', '/api/tasks', { title: 'Synthetic obsolete checklist', projectId: project.id })).body;
const server = await new Promise<any>(resolve => {
  const instance = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => resolve(instance));
});
const apiUrl = `http://127.0.0.1:${server.address().port}`;
const directory = mkdtempSync(join(tmpdir(), 'lucid-tools-smoke-'));
const store = new RuntimeStore(join(directory, 'runtime.sqlite'));
const controller = new AbortController();
const executor = provider === 'codex' ? new CodexExecutor() : new ClaudeAgentExecutor();
let calls = 0;
const worker = new LucidInvocationWorker({
  account: () => ({ apiUrl, apiKey: ALICE.key }), store, signal: controller.signal,
  mcp: (account, cwd) => {
    const configPath = join(cwd, 'mcp.json');
    writeFileSync(configPath, JSON.stringify({ mcpServers: { lucidity: {
      command: process.execPath, args: [createRequire(import.meta.url).resolve('@lucidity/mcp-server')],
      env: { LUCIDITY_API_URL: account.apiUrl, LUCIDITY_API_KEY: account.apiKey },
    } } }), { mode: 0o600 });
    return { configPath, allowedTools: ['mcp__lucidity__*'] };
  },
  executor: { name: provider, run: async input => {
    calls++;
    try { return await executor.run(input); }
    catch (error) { console.error(String(error)); throw error; }
  } },
});
try {
  const runs = [
    { kind: 'message', path: `/api/conversations/${conversation.id}/messages`,
      content: `@lucid Look up tasks assigned to @bob and name the matching task. Set the priority of task ${task.id} to 123. Delete only obsolete task ${obsolete.id}. Carry out those changes now and report the result.` },
    { kind: 'comment', path: `/api/tasks/${task.id}/comments`,
      content: '@lucid Rename this task to "Synthetic renamed checklist" now and report the result.' },
  ];
  for (const run of runs) {
    const sent = await alice('POST', run.path, { id: uuidv7(), content: run.content, invokeLucid: true });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const before = calls, started = Date.now();
    const initialRows = (await alice('GET', run.path)).body;
    await worker.tick();
    await worker.tick();
    assert.equal(calls, before + 1, 'A second poll must not repeat any action');
    const replies = (await alice('GET', run.path)).body;
    const privateReply = await alice('GET', `/api/lucid/invocations/${sent.body.lucidInvocation.id}`);
    assert.equal(privateReply.body.invocation.status, 'completed', JSON.stringify(privateReply));
    const reply = { content: privateReply.body.response };
    assert.deepEqual(replies.map((row: any) => row.id), initialRows.map((row: any) => row.id), 'Completion must not post a shared reply');
    const updated = (await alice('GET', `/api/tasks/${task.id}`)).body;
    if (run.kind === 'message') {
      assert.equal(updated.priority, 123);
      assert.equal((await alice('GET', `/api/tasks/${obsolete.id}`)).status, 404);
      assert.match(reply.content, /Synthetic launch checklist/i);
    } else assert.equal(updated.title, 'Synthetic renamed checklist');
    console.log(JSON.stringify({ provider, kind: run.kind, status: 'passed', ms: Date.now() - started, reply: reply.content }));
  }
} finally {
  controller.abort();
  await worker.drain();
  await executor.dispose();
  store.close();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  rmSync(directory, { recursive: true, force: true });
}
process.exit(0);
