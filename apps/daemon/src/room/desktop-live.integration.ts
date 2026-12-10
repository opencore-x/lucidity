import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { RoomClient } from '@lucidity/shared/room-client';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { uuidv7 } from 'uuidv7';
import { CodexExecutor, ClaudeAgentExecutor, encodeSession, decodeSession, type LucidHarness } from '@lucidity/runtime';
import type { DaemonConfig } from '../config.js';
import type { Vault } from '../vault.js';
import { startRoomClient } from './client.js';
import { TurnLogStore } from '../turnLog.js';
import { randomUUID } from 'node:crypto';


if (process.env.LUCIDITY_LIVE_DESKTOP !== '1') throw new Error('Opt in with LUCIDITY_LIVE_DESKTOP=1; this uses your provider account on a disposable repository.');

test('real provider conversation resumes across clients and a daemon restart', { timeout: 180000 }, async () => {
  const { server, wss, port } = await startTestServer();
  const root = mkdtempSync(join(tmpdir(), 'lucid-desktop-continuity-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.com');
  writeFileSync(join(repo, 'README'), 'fixture\n');
  git('add', '.'); git('commit', '-qm', 'fixture');
  let logs = new TurnLogStore({ dir: join(root, 'turns') });
  let workspaces = new WorkspaceRegistry(logs.runtime, () => [{ id: 'repo', path: repo }], join(root, 'workers'));
  const calls: { id: string; resume?: string }[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let host: WebSocket | undefined;
  const views = new Set<WebSocket>();
  // This fixture isolates the daemon's queue/history. Controller authorization
  // is separately exercised against the actual API relay in its socket suite.
  wss.on('connection', (socket, req) => {
    if (new URL(req.url!, 'http://fixture').searchParams.get('role') === 'daemon') {
      host = socket;
      socket.on('message', (raw) => { for (const view of views) if (view.readyState === WebSocket.OPEN) view.send(raw.toString()); });
    } else {
      views.add(socket);
      socket.on('close', () => views.delete(socket));
      socket.on('message', (raw) => host?.send(raw.toString()));
      socket.send(JSON.stringify({ type: 'presence', daemonConnected: true, readOnly: false }));
    }
  });
  const provider = process.env.LUCIDITY_LIVE_PROVIDER ?? 'codex';
  if (!['codex', 'claude'].includes(provider)) throw new Error('Choose codex or claude');
  let executor = provider === 'codex' ? new CodexExecutor() : new ClaudeAgentExecutor();
  const marker = 'fixture-' + randomUUID();
  let providerSession: string | undefined;
  const start = () => startRoomClient({
    computerId: 'continuity-fixture', config: { ...baseConfig(port), repos: [{ id: 'repo', path: repo }] },
    harness: fakeHarness, vault: fakeVault, turnLogs: logs, workspaces, logger: () => {},
    async codeHandler(req, { send }) {
      calls.push({ id: req.id, resume: req.resume });
      if (calls.length === 1) await gate;
      for await (const event of executor.runStream({ requestId: req.id, userPrompt: req.prompt,
        resume: req.resume ? decodeSession(req.resume).id : undefined,
        cwd: repo, noTools: true, timeoutMs: 60000 })) {
        if (event.type === 'session' || event.type === 'done' && event.sessionId) {
          providerSession ??= event.sessionId;
          assert.equal(event.sessionId, providerSession, 'The provider session must remain identical');
          send({ ...event, requestId: req.id, sessionId: encodeSession({ provider: provider as 'claude' | 'codex', id: event.sessionId! }) });
        } else send({ ...event, requestId: req.id });
      }
    },
  });
  let daemon = start();
  const view = (deviceId: string) => new RoomClient({
    url: `ws://127.0.0.1:${port}/api/room`, deviceId, requestId: uuidv7, retryMs: 10,
    socket: (url) => new WebSocket(url),
  });
  const mobile = view('mobile'), desktop = view('desktop');
  const until = async (condition: () => boolean) => {
    for (let i = 0; i < 18000; i++) {
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail('Timed out waiting for continuity');
  };
  try {
    await until(() => Boolean(host));
    mobile.start(); desktop.start();
    await until(() => Boolean(mobile.presence && desktop.presence));
    const first = uuidv7();
    mobile.send({ id: first, kind: 'code', repoId: 'repo', mode: 'in-place', prompt: `Remember this marker for this test conversation: ${marker}. Reply only with that exact marker. Do not use tools.`, stream: true });
    await until(() => calls.length === 1);
    const history = await desktop.request({ id: uuidv7(), kind: 'workspaces', command: { action: 'history', repoId: 'repo', checkout: true } });
    assert.equal(history.kind, 'workspaces');
    if (history.kind !== 'workspaces') assert.fail('Expected workspace history');
    assert.ok(history.snapshot.runs?.[0]?.prompt.includes(marker));
    assert.equal(history.snapshot.runs?.[0]?.terminated, false);
    desktop.watchTurn(first, logs.read(first).maxSeq);
    mobile.close(); desktop.close();
    release();
    await until(() => logs.read(first).terminated);
    assert.equal(calls.length, 1, 'closing both UI clients does not cancel or restart inference');
    desktop.start();
    await until(() => Boolean(desktop.presence));
    const recovered = await desktop.request({ id: uuidv7(), kind: 'workspaces', command: { action: 'history', repoId: 'repo', checkout: true } });
    assert.equal(recovered.kind, 'workspaces');
    if (recovered.kind !== 'workspaces') assert.fail('Expected recovered history');
    assert.ok(String(recovered.snapshot.runs?.[0]?.frames.at(-1)?.text).includes(marker), JSON.stringify(recovered.snapshot.runs?.[0]?.frames.at(-1)));
    const savedSession = encodeSession({ provider: provider as 'claude' | 'codex', id: providerSession! });
    assert.equal(recovered.snapshot.checkout?.resume, savedSession);
    daemon.stop(); await daemon.drain(); await executor.dispose(); logs.runtime.close();
    logs = new TurnLogStore({ dir: join(root, 'turns') });
    workspaces = new WorkspaceRegistry(logs.runtime, () => [{ id: 'repo', path: repo }], join(root, 'workers'));
    executor = provider === 'codex' ? new CodexExecutor() : new ClaudeAgentExecutor();
    const oldHost = host; daemon = start(); await until(() => host !== oldHost);
    const second = uuidv7();
    desktop.send({ id: second, kind: 'code', repoId: 'repo', mode: 'in-place', prompt: 'What exact marker did I ask you to remember? Reply only with that marker, without using tools.', stream: true });
    await until(() => logs.read(second).terminated);
    assert.deepEqual(calls, [{ id: first, resume: undefined }, { id: second, resume: savedSession }]);
    assert.ok(String(logs.read(second).frames.at(-1)?.text).includes(marker), JSON.stringify(logs.read(second).frames.at(-1)));
    desktop.close(); mobile.start(); await until(() => Boolean(mobile.presence));
    const third = uuidv7();
    mobile.send({ id: third, kind: 'code', repoId: 'repo', mode: 'in-place', prompt: 'Repeat the same marker once more, using only conversation memory.', stream: true });
    await until(() => logs.read(third).terminated);
    assert.equal(calls.length, 3); assert.equal(calls[2]!.resume, savedSession);
    assert.ok(String(logs.read(third).frames.at(-1)?.text).includes(marker), JSON.stringify(logs.read(third).frames.at(-1)));
    console.log(`PASS: ${provider} real session; three requests, three executions, mobile → desktop → mobile, daemon/provider restart, identical session.`);
  } finally {
    release(); mobile.close(); desktop.close(); daemon.stop();
    await daemon.drain(); await executor.dispose();
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    logs.runtime.close();
    rmSync(root, { recursive: true, force: true });
  }
});

const baseConfig = (port: number): DaemonConfig => ({
  apiKey: 'luc_test',
  apiUrl: `http://127.0.0.1:${port}`,
  machineName: 'Test Machine',
  briefingTime: '08:00',
  chatModel: 'haiku',
  chatEffort: 'low',
  codeModel: 'opus',
  codeEffort: 'high',
  delivery: 'stdout',
  vaultPath: '/tmp/lucid-nonexistent-vault',
  reflect: false,
  chatPort: 4849,
  weeklyReview: false,
  weeklyReviewDay: 0,
  weeklyReviewTime: '18:00',
  repos: [],
  repoRoots: [],
  allowInPlace: true,
  capabilities: { tasks: false, memory: false, connected: false, automations: true },
  agentMode: 'off',
  shellCwd: '/tmp/lucid-nonexistent-projects',
});

const fakeVault: Vault = {
  path: '',
  readPersona: () => 'persona',
  readMemoryFacts: () => [],
  writeMemoryFacts: () => {},
  writeSessionLog: () => {},
};

const fakeHarness: LucidHarness = {
  ask: async () => ({ text: 'PONG', sessionId: 'sess-1' }),
  askStream: async function* () {},
  briefing: async () => ({ text: 'brief' }),
  attentionBoard: async () => ({ boards: [{ text: 'board' }] }),
  briefingStream: async function* () {},
  journal: async () => ({ entries: [] }),
};

function startTestServer(): Promise<{
  server: Server;
  wss: WebSocketServer;
  port: number;
}> {
  return new Promise((resolve) => {
    // 404 non-upgrade requests fast so the client's best-effort context fetch
    // (GET /api/users/me) fails immediately instead of hanging.
    const server = createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    const wss = new WebSocketServer({ server });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        wss,
        port: typeof addr === 'object' && addr ? addr.port : 0,
      });
    });
  });
}
