/**
 * Runs the real durable queue and `runCodeTurn` against the pinned Claude CLI or the real Codex
 * app-server, with a loopback model API that can be taken away. No account or network is used.
 *
 *   tsx scripts/provider-drop/scenarios.mts <claude|codex> <scenario> <before|after>
 *
 * `before` is the queue without the offline hold. Run from apps/daemon with a throwaway HOME.
 * DROP_SRC points at another copy of `src` to run that code instead, for a before and after.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { uuidv7 } from 'uuidv7';
import { query } from '../../../../packages/runtime/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs';
import { ClaudeAgentExecutor, CodexExecutor, CodexRpc, type AgentExecutor } from '@lucidity/runtime';
import { fakeModelApi } from './fakeModelApi.mjs';

const src = process.env.DROP_SRC || join(import.meta.dirname, '../../src');
const from = <T,>(path: string) => import(join(src, path)) as Promise<T>;
const { runCodeTurn } = await from<typeof import('../../src/coding/runCodeTurn.js')>('coding/runCodeTurn.ts');
const { LaneQueue } = await from<typeof import('../../src/queue.js')>('queue.ts');
const { providerReachable } = await from<typeof import('../../src/room/providerReachable.js')>('room/providerReachable.ts');
const { DurableTurnQueue } = await from<typeof import('../../src/room/turnQueue.js')>('room/turnQueue.ts');
const { TurnLogStore } = await from<typeof import('../../src/turnLog.js')>('turnLog.ts');

const [provider, scenario, variant] = process.argv.slice(2) as ['claude' | 'codex', string, 'before' | 'after'];
/** Set for the restart scenario, whose second process picks up the files the first one left. */
const second = process.env.DROP_PHASE === '2';
const root = process.env.DROP_ROOT ?? mkdtempSync(join(tmpdir(), 'provider-drop-'));
mkdirSync(root, { recursive: true });
const api = await fakeModelApi();
const repo = join(root, 'repo');
mkdirSync(repo, { recursive: true });
if (!second) for (const args of [['init', '-q'], ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-qm', 'init', '--allow-empty']])
  execFileSync('git', args, { cwd: repo });
const namesFile = join(root, 'names.json');
const saved = second ? JSON.parse(readFileSync(namesFile, 'utf8')) as { began: number; names: [string, string][]; waits: string[] } : undefined;
const began = saved?.began ?? Date.now();
const seconds = () => Math.round((Date.now() - began) / 100) / 10;
const note = (text: string) => console.log(`${seconds()}s ${text}`);

/** A ChatGPT login whose backend refuses connections: the real app-server's offline answer. */
function codexHome(name: string, offline: boolean) {
  const home = join(root, name);
  mkdirSync(home, { recursive: true });
  const base = offline ? 'http://127.0.0.1:9' : api.url;
  writeFileSync(join(home, 'config.toml'), `openai_base_url = "${base}/v1"\nchatgpt_base_url = "${base}/backend-api"\n`);
  const jwt = (claims: object) => `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c2ln`;
  const claims = jwt({ email: 'synthetic@example.com', exp: 4_102_444_800,
    'https://api.openai.com/auth': { chatgpt_plan_type: 'pro', chatgpt_account_id: 'acct-synthetic', chatgpt_user_id: 'user-synthetic' } });
  writeFileSync(join(home, 'auth.json'), JSON.stringify(offline
    ? { auth_mode: 'chatgpt', OPENAI_API_KEY: null, last_refresh: new Date().toISOString(),
      tokens: { id_token: claims, access_token: claims, refresh_token: 'synthetic', account_id: 'acct-synthetic' } }
    : { auth_mode: 'apikey', OPENAI_API_KEY: 'sk-synthetic' }), { mode: 0o600 });
  return home;
}

let offlineStart = false;
function executor(): { executor: AgentExecutor; env?: Record<string, string> } {
  if (provider === 'claude') return {
    env: { ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: 'sk-ant-synthetic', CLAUDE_CONFIG_DIR: join(root, '.claude'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    executor: new ClaudeAgentExecutor({ query: ((args: Parameters<typeof query>[0]) => {
      const active = query(args);
      // The fixture has no subscription; everything after this check is the real CLI.
      active.accountInfo = async () => ({ subscriptionType: 'Claude Max', apiProvider: 'firstParty' });
      return active;
    }) as never }),
  };
  return { executor: new CodexExecutor({ connect: (cwd) => {
    const offline = offlineStart;
    const home = codexHome(offline ? 'codex-offline' : 'codex', offline);
    const rpc = new CodexRpc(undefined, cwd, { CODEX_HOME: home });
    if (offline) return rpc;
    const request = rpc.request.bind(rpc);
    rpc.request = (async (method: string, params: never, signal: never) => method === 'account/read'
      ? { account: { type: 'chatgpt', planType: 'pro', email: 'synthetic@example.com' }, requiresOpenaiAuth: true }
      : request(method as never, params, signal)) as typeof rpc.request;
    return rpc;
  } }) };
}

const logs = new TurnLogStore({ dir: join(root, 'turns') });
const waits: string[] = saved?.waits ?? [];
const agent = executor();
function start() {
  const queue = new DurableTurnQueue({
    dir: logs.queueDirectory(), logs, lanes: new LaneQueue(),
    sendRaw: (frame) => {
      const event = frame as { type?: string; waiting?: string; message?: string; requestId: string };
      if (event.type === 'queue_state' && event.waiting) {
        const line = `${names.get(event.requestId)} ${event.message}`;
        if (waits.at(-1) !== line) { waits.push(line); note(`shown: ${line}`); }
      }
    },
    ...(variant === 'after' ? { offline: { reachable: (name: 'claude' | 'codex') => providerReachable(name, api.url) } } : {}),
    execute: (request, hold) => runCodeTurn(request as never, {
      repos: [{ id: 'repo', path: repo }], executor: agent.executor, hold,
      prepareWorkspace: async () => ({ path: repo, branch: 'fixture', mode: 'worktree' as const, env: agent.env }),
      send: (frame) => {
        const event = frame as Record<string, unknown>;
        logs.append(request.id, event);
        if (event.type === 'delta') note(`${names.get(request.id) ?? 'batch check'} output`);
        if (event.type === 'done' || event.type === 'error') note(`${names.get(request.id) ?? 'batch check'} ${event.type} ${String(event.message ?? '')}${event.type === 'error' ? ` [kind=${event.kind} code=${event.code}]` : ''}`);
      },
    }),
  });
  queue.wake();
  return queue;
}

const names = new Map<string, string>(saved?.names);
let previous: string | undefined;
const queue = start();
function send(name: string) {
  const id = uuidv7();
  names.set(id, name);
  queue.enqueue({ id, kind: 'code', senderKind: 'human', repoId: 'repo', mode: 'worktree', stream: true, queue: true,
    prompt: `marker-${name}`, ...(previous ? { afterRequestId: previous } : {}) });
  previous = id;
  note(`sent ${name}`);
}
const settled = () => [...names.keys()].every(id => logs.read(id).terminated);
async function finish(limit: number) {
  while (!settled() && seconds() < limit) await sleep(500);
  if (!settled()) note('still not finished');
}
async function until(check: () => boolean, limit: number) {
  while (!check() && seconds() < limit) await sleep(200);
}
const down = async () => { note('network down'); await api.down(); };
const up = async () => { offlineStart = false; note('network up'); await api.up(); };
const idOf = (name: string) => [...names].find(([, value]) => value === name)![0];
const terminal = (name: string) => logs.read(idOf(name)).frames.find(frame => ['done', 'error', 'cancelled'].includes(String(frame.type)));
/** A loses its connection after output with three messages behind it. The person then carries on. */
async function lose(how: 'drop' | 'cut', act?: (step: 'held') => Promise<void>) {
  if (how === 'cut') api.cut = true; else api.stall = true;
  send('A'); send('B'); send('C'); send('D');
  if (how === 'drop') {
    await until(() => logs.read(idOf('A')).frames.some(frame => frame.type === 'delta'), 60);
    await down(); api.stall = false;
    await sleep(300_000); await up();
  }
  await until(() => !!terminal('A'), 560);
  api.cut = false;
  await sleep(10_000);
  const ran = () => ['B', 'C', 'D'].filter(name => api.requests.some(text => text.includes(`marker-${name}`)));
  note(`10s after A ended, ran by themselves: ${ran().join(' ') || 'none'}`);
  await act?.('held');
  const waiting = ['B', 'C', 'D'].find(name => !terminal(name));
  if (waiting) { note(`resume`); await queue.control(idOf(waiting), 'resume'); }
  await finish(700);
}
async function dropAfterOutput(ms: number) {
  api.stall = true; send('A'); send('B');
  await until(() => logs.read([...names.keys()][0]!).frames.some(frame => frame.type === 'delta'), 60);
  await down(); api.stall = false;
  await sleep(ms); await up();
  await finish(ms / 1000 + 370);
}

const scenarios: Record<string, () => Promise<void>> = {
  async outage10() {
    await down(); send('A');
    await sleep(600_000); await up();
    await finish(900);
  },
  async queue3() {
    await down(); send('A'); send('B'); send('C');
    await sleep(240_000); await up();
    await finish(540);
  },
  /** Drops of 5 to 40 seconds before the answer starts, with the request reaching the server in between. */
  async flapping() {
    api.silent = true; send('A');
    for (const gap of [5, 10, 40, 5, 20]) {
      await sleep(4_000); await down();
      await sleep(gap * 1000); await up();
    }
    await sleep(4_000); await down(); api.silent = false;
    await sleep(8_000); await up();
    await finish(600);
  },
  async beforeOutput() {
    api.silent = true; send('A');
    await until(() => api.requests.length > 0, 60);
    await down(); api.silent = false;
    await sleep(30_000); await up();
    await finish(400);
  },
  async afterOutput() { await dropAfterOutput(30_000); },
  /** Longer than Claude's own retries, so the turn has to give up partway. */
  async afterOutputLong() { await dropAfterOutput(300_000); },
  /** The daemon is killed while the message is waiting (or, before, while the provider retries). */
  async restart() {
    if (!second) {
      await down(); send('A'); send('B');
      if (variant === 'after') await until(() => waits.length > 0, 300);
      else await sleep(30_000);
      note('daemon killed');
      writeFileSync(namesFile, JSON.stringify({ began, names: [...names], waits }));
      process.kill(process.pid, 'SIGKILL');
    }
    await api.down();
    note('daemon started');
    await sleep(5_000); await up();
    await finish(540);
  },
  async lost() { await lose('drop'); },
  /** The server stays reachable and every answer is cut, which is how Codex gives up. */
  async cut() { await lose('cut'); },
  async lostStop() {
    await lose('drop', async () => {
      if (!terminal('B')) note(`stopped B: ${await queue.cancelWaiting(idOf('B'))}`);
      await sleep(5_000);
    });
  },
  async lostRestart() {
    if (!second) {
      await lose('drop', async () => {
        note('daemon killed');
        writeFileSync(namesFile, JSON.stringify({ began, names: [...names], waits }));
        process.kill(process.pid, 'SIGKILL');
      });
    }
    await sleep(10_000);
    note(`daemon started, ran by themselves: ${['B', 'C', 'D'].filter(name => api.requests.some(text => text.includes(`marker-${name}`))).join(' ') || 'none'}`);
    const waiting = ['B', 'C', 'D'].find(name => !terminal(name));
    if (waiting) { note('resume'); await queue.control(idOf(waiting), 'resume'); }
    await finish(700);
  },
  /** Codex with a ChatGPT login cannot even look up the workspace while offline. */
  async offlineStart() {
    offlineStart = true; await down(); send('A'); send('B');
    await sleep(45_000); await up();
    await finish(300);
  },
};

await scenarios[scenario]!();
const result = [...names].map(([id, name]) => {
  const frames = logs.read(id).frames;
  const terminal = frames.filter(frame => ['done', 'error', 'cancelled'].includes(String(frame.type)));
  return { name, outcome: terminal.map(frame => String(frame.type)).join('+') || 'waiting',
    message: terminal.find(frame => frame.type === 'error')?.message,
    reachedModel: api.requests.filter(text => text.includes(`marker-${name}`)).length,
    replies: frames.filter(frame => frame.type === 'done').length,
    ...(name !== 'A' ? { sameSession: api.history.some((text, at) => api.requests[at]!.includes(`marker-${name}`) && text.includes('marker-A')) } : {}) };
});
console.log('RESULT', JSON.stringify({ provider, scenario, variant, seconds: seconds(), result }));
queue.stop();
await api.down();
process.exit(0);
