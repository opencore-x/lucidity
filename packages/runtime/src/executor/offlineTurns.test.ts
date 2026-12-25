import test from 'node:test';
import assert from 'node:assert/strict';
import type { query, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { AsyncQueue } from './asyncQueue.js';
import { ClaudeAgentExecutor } from './claudeAgent.js';
import { CodexExecutor } from './codex.js';
import { codexErrorKind } from './codexErrors.js';
import { CodexAccountLookupError, CodexRpcError, unstartedConnectionFailure, type CodexConnection, type RpcMessage } from './codexRpc.js';
import { ProviderError } from './providerError.js';
import { ProviderRouter } from './providerRouter.js';
import type { ExecutorStreamEvent } from './types.js';

const scope = { threadId: 'thread', turnId: 'turn' };
const reconnecting = (message: string, httpStatusCode: number | null = null): RpcMessage => ({ method: 'error', params: { ...scope,
  willRetry: true, error: { message, codexErrorInfo: { responseStreamDisconnected: { httpStatusCode } } } } });
const delta: RpcMessage = { method: 'item/agentMessage/delta', params: { ...scope, delta: 'Hello' } };
const completed = (status: string): RpcMessage => ({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status } } });

/** Plays `onStart` when the turn starts and `onInterrupt` if the executor gives the turn back. */
function codex(onStart: RpcMessage[], onInterrupt: RpcMessage[] = [completed('interrupted')]) {
  const events = new AsyncQueue<RpcMessage>();
  const calls: string[] = [];
  const connection: CodexConnection = {
    events,
    async request<T>(method: string) {
      calls.push(method);
      if (method === 'account/read') return { account: { type: 'chatgpt' } } as T;
      if (method === 'config/read') return { config: {} } as T;
      if (method === 'thread/start') return { thread: { id: 'thread' } } as T;
      if (method === 'turn/start') {
        setTimeout(() => onStart.forEach(event => events.push(event)), 5);
        return { turn: { id: 'turn' } } as T;
      }
      if (method === 'turn/interrupt') onInterrupt.forEach(event => events.push(event));
      return {} as T;
    },
    respond() {},
    close() { events.end(); },
  };
  return { calls, executor: new CodexExecutor({ connect: () => connection }) };
}

async function drain(stream: AsyncIterable<ExecutorStreamEvent>) {
  const events: ExecutorStreamEvent[] = [];
  try { for await (const event of stream) events.push(event); }
  catch (error) { return { events, error: error as ProviderError }; }
  return { events, error: undefined };
}

test('Codex gives back a turn that only waited for a connection, after interrupting it', async () => {
  const { executor, calls } = codex([reconnecting('Reconnecting... 2/5'), reconnecting('Reconnecting... waiting for network')]);
  const { events, error } = await drain(executor.runStream({ userPrompt: 'hi', releaseWhenOffline: { afterMs: 30 } }));
  assert.ok(calls.includes('turn/interrupt'));
  assert.equal(error?.kind, 'connection');
  assert.equal(error?.unstarted, true);
  assert.deepEqual(events.filter(event => event.type === 'retry').map(event => event.type === 'retry' && [event.attempt, event.maxRetries, event.kind]),
    [[2, 5, 'connection'], [5, 5, 'connection']]);
});

test('Codex output that beats the interrupt means the turn is not offered again', async () => {
  const { executor } = codex([reconnecting('Reconnecting... waiting for network')], [delta, completed('interrupted')]);
  const { events, error } = await drain(executor.runStream({ userPrompt: 'hi', releaseWhenOffline: { afterMs: 20 } }));
  assert.ok(events.some(event => event.type === 'delta'));
  assert.equal(error?.kind, 'connection');
  assert.equal(error?.unstarted, undefined);
});

test('Codex is left alone when it reconnects in time, has output, is busy, or nobody can hold the turn', async () => {
  const cases: Array<[RpcMessage[], number | undefined]> = [
    [[reconnecting('Reconnecting... 2/5'), delta, completed('completed')], 30],
    [[delta, reconnecting('Reconnecting... 2/5')], 20],
    [[reconnecting('Reconnecting... 2/5', 529)], 20],
    [[reconnecting('Reconnecting... waiting for network')], undefined],
  ];
  for (const [start, afterMs] of cases) {
    const { executor, calls } = codex(start);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 80);
    await drain(executor.runStream({ userPrompt: 'hi', signal: controller.signal, ...(afterMs ? { releaseWhenOffline: { afterMs } } : {}) }));
    const stoppedByTest = !start.some(event => event.method === 'turn/completed');
    assert.equal(calls.filter(method => method === 'turn/interrupt').length, stoppedByTest ? 1 : 0);
  }
});

function claude(messages: unknown[], failure?: Error) {
  const fake = (() => Object.assign((async function* () {
    for (const message of messages) yield message as SDKMessage;
    if (failure) throw failure;
  })(), { close() {}, accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai' }) })) as unknown as typeof query;
  return new ClaudeAgentExecutor({ query: fake });
}
const retry = (status: number | null) => ({ type: 'system', subtype: 'api_retry', attempt: 10, max_retries: 10, retry_delay_ms: 1,
  error_status: status, error: status ? 'overloaded' : 'unknown', session_id: 's', uuid: 'r' });
const failed = (result: string) => ({ type: 'result', subtype: 'success', is_error: true, result, session_id: 's', total_cost_usd: 0 });
const block = { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, session_id: 's', uuid: 'b' };

test('Claude marks a turn unstarted only when the model never answered', async () => {
  const offline = await drain(claude([retry(null), failed('API Error: Connection refused')]).runStream({ userPrompt: 'hi' }));
  assert.equal(offline.error?.kind, 'connection');
  assert.equal(offline.error?.unstarted, true);
  const thrown = await drain(claude([retry(null)], new Error('API Error: Connection refused')).runStream({ userPrompt: 'hi' }));
  assert.equal(thrown.error?.unstarted, true);
  const answered = await drain(claude([block, retry(null), failed('API Error: Connection refused')]).runStream({ userPrompt: 'hi' }));
  assert.equal(answered.error?.unstarted, undefined);
  const busy = await drain(claude([retry(529), failed('API Error: 529 overloaded')]).runStream({ userPrompt: 'hi' }));
  assert.notEqual(busy.error?.kind, 'connection');
  assert.equal(busy.error?.unstarted, undefined);
});

test('only setup failures and marked connection errors count as never started', () => {
  const routing = (method: string) => new CodexRpcError('workspace routing discovery failed', method, 'rejected');
  assert.equal(unstartedConnectionFailure(routing('account/read')), 'possible');
  assert.equal(unstartedConnectionFailure(routing('turn/start')), undefined);
  assert.equal(unstartedConnectionFailure(new CodexAccountLookupError(false, true)), 'possible');
  assert.equal(unstartedConnectionFailure(new CodexAccountLookupError()), undefined);
  assert.equal(unstartedConnectionFailure(new ProviderError('x', { kind: 'connection', unstarted: true })), 'certain');
  assert.equal(unstartedConnectionFailure(new ProviderError('x', { kind: 'connection' })), undefined);
  assert.equal(unstartedConnectionFailure(new ProviderError('x', { kind: 'sign_in', unstarted: true })), undefined);
  assert.equal(unstartedConnectionFailure(new Error('connection refused')), undefined);
});

test('a loadout that could not reach any provider keeps the turn holdable', async () => {
  const offline = { async *runStream() { throw new ProviderError('offline', { kind: 'connection', unstarted: true }); } };
  const slot = (provider: 'claude' | 'codex') => ({ provider, selection: 'model' as const, model: 'default', effort: 'auto' as const });
  const router = new ProviderRouter({ claude: offline, codex: offline } as never, () => ({ provider: 'claude' }),
    { loadout: () => [slot('claude'), slot('codex')] });
  const { error } = await drain(router.runStream({ userPrompt: 'hi' }));
  assert.equal(error?.unstarted, true);
  assert.match(error!.message, /No model in this loadout could start/);
});

test('a Codex answer cut by the network is a connection error, a server message with the same prefix is not', () => {
  assert.equal(codexErrorKind('other', 'stream disconnected before completion: Transport error: network error: error decoding response body'), 'connection');
  assert.equal(codexErrorKind('other', 'stream disconnected before completion: Rate limit reached for this model.'), undefined);
});
