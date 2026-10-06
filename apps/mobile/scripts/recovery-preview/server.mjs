import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const { WebSocketServer } = createRequire(
  new URL('../../../daemon/package.json', import.meta.url),
)('ws');
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { TurnLogStore } from '../../../daemon/dist/turnLog.js';
import { WorkspaceRegistry } from '../../../daemon/dist/coding/workspaceRegistry.js';
import { DurableTurnQueue } from '../../../daemon/dist/room/turnQueue.js';
import { dispatchRequest } from '../../../daemon/dist/room/client.js';
import { LaneQueue } from '../../../daemon/dist/queue.js';
const root = fileURLToPath(
  new URL('../../../../.context/recovery-preview/', import.meta.url),
);
const repo = join(root, 'repo');
mkdirSync(repo, { recursive: true });
const git = (...args) =>
  execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
if (!existsSync(join(repo, '.git'))) {
  git('init', '-qb', 'recovery-check');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.com');
  writeFileSync(join(repo, 'example.txt'), 'Before\n');
  git('add', '.');
  git('commit', '-qm', 'Fixture');
}
const id = '019c3705-bee7-7d39-aed8-18bfd0344870';
const logs = new TurnLogStore({ dir: join(root, 'turns') });
const registry = new WorkspaceRegistry(logs.runtime, () => [
  { id: 'fixture', path: repo },
]);
if (!logs.runtime.command(id)) {
  const request = {
    id,
    kind: 'code',
    repoId: 'fixture',
    mode: 'in-place',
    prompt: 'Edit the example and publish it.',
    stream: true,
    senderKind: 'human',
    queue: true,
  };
  logs.runtime.accept(request, { request, state: 'running' });
  logs.append(id, {
    type: 'delta',
    text: 'Edited the example. Publishing started.',
  });
  logs.append(id, {
    type: 'tool_call',
    name: 'Publish',
    phase: 'start',
    itemId: 'effect',
  });
  logs.append(id, {
    type: 'approval_request',
    id: 'expired',
    toolName: 'Publish',
  });
  logs.runtime.set('provider-runs', id, {
    version: 1,
    provider: 'codex',
    requestId: id,
    ownerPid: 0,
    cwd: repo,
  });
  writeFileSync(join(repo, 'example.txt'), 'Edited before interruption\n');
  writeFileSync(join(repo, 'manual.txt'), 'Later manual edit\n');
  writeFileSync(join(root, 'external-effect'), 'Synthetic publish happened\n');
  const followup = {
    ...request,
    id: '019c3705-bee7-7d39-aed8-18bfd0344871',
    prompt: 'Announce the release',
    afterRequestId: id,
  };
  logs.runtime.accept(followup, { request: followup, state: 'queued' });
}
const server = createServer(async (req, res) => {
  if (req.url !== '/state') {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      history: await registry.command({
        action: 'history',
        repoId: 'fixture',
        checkout: true,
      }),
      reviews: logs.runtime.list('run-reviews'),
    }),
  );
});
const sockets = new WebSocketServer({ server });
const broadcast = (event) => {
  for (const socket of sockets.clients)
    if (socket.readyState === 1) socket.send(JSON.stringify(event));
};
const queue = new DurableTurnQueue({
  dir: logs.queueDirectory(),
  logs,
  lanes: new LaneQueue(),
  sendRaw: broadcast,
  execute: async (request) => {
    const result = logs.append(request.id, {
      type: 'done',
      requestId: request.id,
      text: 'Synthetic continuation accepted. No provider or external action was called.',
    });
    broadcast(result);
  },
});
logs.reconcile((requestId) => queue.owns(requestId));
queue.wake();
sockets.on('connection', (socket) => {
  const send = (event) => socket.send(JSON.stringify(event));
  send({
    type: 'presence',
    daemonConnected: true,
    machine: 'Isolated recovery fixture',
    runtime: {
      protocol: 1,
      features: ['workspaces', 'checkout-history', 'turn-queue'],
      permissions: ['workspaces', 'checkout-history'],
      providers: {
        claude: { auth: 'unknown', allowance: 'unknown' },
        codex: { auth: 'unknown', allowance: 'unknown' },
      },
      defaults: { chat: 'codex', code: 'codex' },
    },
  });
  socket.on('message', (raw) => {
    if (String(raw) === '{"type":"ping"}') {
      send({ type: 'pong' });
      return;
    }
    void dispatchRequest(String(raw), {
      harness: {},
      askContext: async () => ({}),
      briefingContext: async () => ({}),
      send,
      sendRaw: send,
      turnLogs: logs,
      turnQueue: queue,
      workspaces: registry,
      inFlight: new Map(),
    });
  });
});
server.listen(8117, '127.0.0.1', () =>
  console.log('Recovery fixture on 127.0.0.1:8117; synthetic effects only'),
);
