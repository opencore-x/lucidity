import type { BackgroundRelease } from './types.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type {
  query,
  SDKAssistantMessageError,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import {
  ClaudeAgentExecutor,
  claudeAgentOptions,
  claudeErrorKind,
  requireClaudeSubscription,
} from './claudeAgent.js';
import { SteeringDeliveryUnknown } from './liveTurns.js';
import { ProviderError } from './providerError.js';
import { decodeSession, ProviderRouter } from './providerRouter.js';

test('Claude publishes attachment receipts only from successful matching tool results', async () => {
  const attachment = { id: '0192f3a0-0000-7000-8000-000000000001', name: 'report.pdf', mediaType: 'application/pdf', size: 9, sha256: 'b'.repeat(64), origin: 'generated' as const };
  const fake = (() => Object.assign((async function* () {
    for (const [name, failed] of [['Read', false], ['mcp__lucidity__attach_file', true], ['mcp__lucidity__attach_file', false]] as const) {
      yield { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', name, id: 'tool' } } } as SDKMessage;
      yield { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tool', is_error: failed,
        content: [{ type: 'text', text: JSON.stringify({ type: 'lucidity.attachment', attachment }) }] }] } } as SDKMessage;
    }
    yield { type: 'result', subtype: 'success', result: 'Attached.', session_id: 's', total_cost_usd: 0 } as SDKMessage;
  })(), { close() {}, accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai', apiKeySource: 'none' }) })) as unknown as typeof query;
  const events = [];
  for await (const event of new ClaudeAgentExecutor({ query: fake }).runStream({ userPrompt: 'Show report' })) events.push(event);
  assert.deepEqual(events.filter((event) => event.type === 'attachment'), [{ type: 'attachment', attachment }]);
});

test('Claude publishes a decision set only from a successful present_decisions result', async () => {
  const set = { id: '0192f3a0-0000-7000-8000-000000000003', title: 'Cleanup', groups: [{ id: 'g', title: 'Built',
    choices: [{ id: 'keep', label: 'Keep', effect: 'none' as const }], items: [{ id: 'a', title: 'A task' }] }] };
  const fake = (() => Object.assign((async function* () {
    for (const [name, failed] of [['Read', false], ['mcp__lucidity__present_decisions', true], ['mcp__lucidity__present_decisions', false]] as const) {
      yield { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', name, id: 'tool' } } } as SDKMessage;
      yield { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tool', is_error: failed,
        content: [{ type: 'text', text: JSON.stringify({ type: 'lucidity.decisions', set }) }] }] } } as SDKMessage;
    }
    yield { type: 'result', subtype: 'success', result: 'Sent.', session_id: 's', total_cost_usd: 0 } as SDKMessage;
  })(), { close() {}, accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai', apiKeySource: 'none' }) })) as unknown as typeof query;
  const events = [];
  for await (const event of new ClaudeAgentExecutor({ query: fake }).runStream({ userPrompt: 'Review these' })) events.push(event);
  assert.deepEqual(events.filter((event) => event.type === 'decisions'), [{ type: 'decisions', set }]);
});

test('Claude forwards the SDK retries of a failing request as retry events', async () => {
  // Shapes captured from the pinned SDK against a server that breaks the TLS handshake. Retries
  // without an HTTP status never got a response, and the ones with a status keep what it meant.
  const retry = (attempt: number, delay: number, status: number | null, error: string) => ({
    type: 'system', subtype: 'api_retry', attempt, max_retries: 3, retry_delay_ms: delay, error_status: status, error,
    session_id: 's', uuid: `retry-${attempt}`,
  }) as unknown as SDKMessage;
  const fake = (() => Object.assign((async function* () {
    yield retry(1, 542, null, 'unknown');
    yield retry(2, 1217, null, 'unknown');
    yield retry(3, 2366, 529, 'overloaded');
    yield { type: 'result', subtype: 'success', is_error: false, result: 'It worked.', session_id: 's', total_cost_usd: 0 } as SDKMessage;
  })(), { close() {}, accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai' }) })) as unknown as typeof query;
  const events = [];
  for await (const event of new ClaudeAgentExecutor({ query: fake }).runStream({ userPrompt: 'hi' })) events.push(event);
  assert.deepEqual(events.filter((event) => event.type === 'retry'), [
    { type: 'retry', attempt: 1, maxRetries: 3, retryInMs: 542, kind: 'connection', provider: 'claude' },
    { type: 'retry', attempt: 2, maxRetries: 3, retryInMs: 1217, kind: 'connection', provider: 'claude' },
    { type: 'retry', attempt: 3, maxRetries: 3, retryInMs: 2366, kind: 'busy', provider: 'claude' },
  ]);
  assert.equal(events.at(-1)?.type, 'done');
});

test('usage reads Claude control data without an inference prompt or transcript scan', async () => {
  for (const available of [false, true]) {
    let closed = false;
    let prompt: AsyncIterable<SDKUserMessage> | undefined;
    const fake = ((args: Parameters<typeof query>[0]) => {
      prompt = args.prompt as AsyncIterable<SDKUserMessage>;
      return Object.assign((async function* () {})(), {
        accountInfo: async () => ({ apiProvider: 'firstParty', subscriptionType: 'max', tokenSource: 'oauth' }),
        ...(available ? { usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async (opts: unknown) => {
          assert.deepEqual(opts, { skipBehaviors: true });
          return { rate_limits_available: true, rate_limits: { seven_day: { utilization: 25 } } };
        } } : {}),
        close: () => { closed = true; },
      });
    }) as unknown as typeof query;
    const result = await new ClaudeAgentExecutor({ query: fake }).usage();
    assert.equal(result.status, available ? 'available' : 'unavailable');
    assert.ok(closed);
    assert.equal((await prompt![Symbol.asyncIterator]().next()).done, true);
  }
});

test('remote design MCP retains HTTP configuration and read-only resource tools', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lucid-claude-design-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const configPath = join(root, 'mcp.json');
  const figma = {
    type: 'http',
    url: 'https://mcp.figma.com/mcp',
    headers: { Authorization: 'Bearer test-only' },
  };
  writeFileSync(configPath, JSON.stringify({ mcpServers: { figma } }));
  const options = claudeAgentOptions({
    userPrompt: 'Design',
    mcp: { configPath, allowedTools: ['mcp__figma__use_figma'] },
    allowedTools: ['ListMcpResources', 'ReadMcpResource'],
  });
  assert.deepEqual(options.mcpServers, { figma });
  assert.ok(
    Array.isArray(options.tools) && options.tools.includes('ReadMcpResource'),
  );
  assert.ok(options.allowedTools?.includes('mcp__figma__use_figma'));
  assert.ok(options.disallowedTools?.includes('Bash'));
  assert.deepEqual(options.settingSources, []);
});

test('a turn can add variables to the agent environment without replacing it', () => {
  const options = claudeAgentOptions({ userPrompt: 'hello', env: { LUCIDITY_PORT: '4110' } });
  assert.equal(options.mcpServersDelivery, 'initialize', 'connector configuration stays off process arguments');
  assert.equal(options.env?.LUCIDITY_PORT, '4110');
  assert.equal(options.env?.PATH, process.env.PATH);
});

test('coding loads inherited MCP alongside Lucidity without auto-approving third-party tools', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-claude-coding-mcp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configPath = join(dir, 'mcp.json');
  const lucidity = { command: process.execPath, args: ['/fixture/mcp.js'] };
  writeFileSync(configPath, JSON.stringify({ mcpServers: { lucidity } }));
  for (const permissionMode of ['default', 'acceptEdits', 'auto', 'bypassPermissions'] as const) {
    const options = claudeAgentOptions({ userPrompt: 'Use my connectors', permissionMode,
      mcp: { configPath, allowedTools: ['mcp__lucidity__*'] } });
    assert.equal(options.strictMcpConfig, false);
    assert.deepEqual(options.settingSources, ['user', 'project', 'local']);
    assert.deepEqual(options.mcpServers, { lucidity });
    assert.deepEqual(options.allowedTools, ['mcp__lucidity__*']);
  }
  for (const approved of [false, true]) {
    let tool: string | undefined;
    const options = claudeAgentOptions({ userPrompt: 'Use connector', permissionMode: 'default',
      onApproval: async request => { tool = request.toolName; return approved; } });
    const decision = await options.canUseTool!('mcp__figma__edit', { file: 'fixture' }, {
      signal: new AbortController().signal, toolUseID: 'connector-tool', requestId: 'connector-approval',
    });
    assert.equal(tool, 'mcp__figma__edit');
    assert.equal(decision?.behavior, approved ? 'allow' : 'deny');
  }
});

test('Claude keeps inherited connectors isolated outside writable coding', () => {
  for (const policy of [
    {},
    { permissionMode: 'plan' as const },
    { permissionMode: 'auto' as const, readTools: [] },
    { permissionMode: 'auto' as const, noTools: true },
    { isolateContext: true, noTools: true },
  ]) {
    assert.equal(claudeAgentOptions({ userPrompt: 'Scoped request', ...policy }).strictMcpConfig, true);
  }
});

test('companion policy cannot regain shell or subagents, and approvals default to deny', async () => {
  const options = claudeAgentOptions({ userPrompt: 'hello' });
  assert.deepEqual(options.settingSources, []);
  assert.ok(options.disallowedTools?.includes('Bash'));
  assert.ok(Array.isArray(options.tools) && !options.tools.includes('Agent'));
  assert.equal(options.strictMcpConfig, true);
  assert.equal(options.env?.ANTHROPIC_API_KEY, undefined);
  assert.equal(options.env?.ANTHROPIC_AUTH_TOKEN, undefined);
  const decision = await options.canUseTool!(
    'Bash',
    {},
    {
      signal: new AbortController().signal,
      toolUseID: 'tool',
      requestId: 'permission',
    },
  );
  assert.equal(decision?.behavior, 'deny');
});

test('Claude live input stays open and a late correction is drained before completion', async () => {
  for (const interrupted of [false, true]) {
  let received: SDKUserMessage | undefined;
  const fakeQuery = ((args: Parameters<typeof query>[0]) => {
    const generator = (async function* (): AsyncGenerator<SDKMessage> {
      const iterator = (args.prompt as AsyncIterable<SDKUserMessage>)[
        Symbol.asyncIterator
      ]();
      await iterator.next();
      yield {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: 'working' },
        },
      } as SDKMessage;
      yield {
        type: 'result',
        subtype: interrupted ? 'error_during_execution' : 'success',
        is_error: interrupted,
        errors: ['[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=null'],
        result: 'original',
        session_id: 's',
        total_cost_usd: 0,
      } as unknown as SDKMessage;
      received = (await iterator.next()).value;
      yield received!;
      yield {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'corrected',
        session_id: 's',
        total_cost_usd: 0,
      } as SDKMessage;
    })();
    return Object.assign(generator, {
      close() {},
      async accountInfo() {
        return {
          apiProvider: 'firstParty',
          tokenSource: 'claude.ai',
          apiKeySource: 'none',
        };
      },
    });
  }) as typeof query;
  const executor = new ClaudeAgentExecutor({ query: fakeQuery });
  const events = [];
  for await (const event of executor.runStream({
    userPrompt: 'start',
    requestId: 'turn',
  })) {
    events.push(event);
    if (event.type === 'delta') await executor.steer('turn', 'use SwiftUI', [{ mediaType: 'image/png', dataBase64: 'aGVsbG8=' }]);
  }
  assert.equal(received?.priority, 'now');
  assert.deepEqual(received?.message.content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGVsbG8=' } },
    { type: 'text', text: 'use SwiftUI' },
  ]);
  assert.deepEqual(
    events.filter((event) => event.type === 'done').map((event) => event.text),
    ['corrected'],
  );
  await assert.rejects(executor.steer('turn', 'too late'), /no longer running/);
  }
});

test('a confirmed Claude steer stays pending until its matching echo, or fails as uncertain', async () => {
  for (const echo of [true, false]) {
    let onReceived!: () => void, allowEcho!: () => void;
    const received = new Promise<void>(resolve => { onReceived = resolve; });
    const gate = new Promise<void>(resolve => { allowEcho = resolve; });
    const fake = ((args: Parameters<typeof query>[0]) => Object.assign((async function* () {
      const input = (args.prompt as AsyncIterable<SDKUserMessage>)[Symbol.asyncIterator]();
      await input.next();
      yield { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Working' } } } as SDKMessage;
      const correction = (await input.next()).value!;
      onReceived();
      await gate;
      if (echo) {
        yield correction;
        yield { type: 'result', subtype: 'success', result: 'Done', session_id: 's', total_cost_usd: 0 } as SDKMessage;
      }
    })(), { close: allowEcho, accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai', apiKeySource: 'none' }) })) as typeof query;
    const executor = new ClaudeAgentExecutor({ query: fake });
    const stream = executor.runStream({ userPrompt: 'Start', requestId: 'turn' })[Symbol.asyncIterator]();
    assert.equal((await stream.next()).value?.type, 'delta');
    let settled = false;
    const steer = executor.steer('turn', 'Please continue', undefined, { requireProviderAck: true }).finally(() => { settled = true; });
    const receipt = echo ? steer : assert.rejects(steer, SteeringDeliveryUnknown);
    const result = stream.next();
    const outcome = echo ? result : assert.rejects(result, /disconnected before completing/);
    try {
      await received;
      assert.equal(settled, false);
      allowEcho();
      await receipt;
      await outcome;
    } finally {
      allowEcho();
      await stream.return?.();
      await executor.dispose();
    }
  }
});

test('Claude delivers an early correction after subscription setup and the initial prompt', async () => {
  let starting!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { starting = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const messages: SDKUserMessage[] = [];
  const fake = ((args: Parameters<typeof query>[0]) => Object.assign((async function* () {
    const incoming = (args.prompt as AsyncIterable<SDKUserMessage>)[Symbol.asyncIterator]();
    messages.push((await incoming.next()).value!);
    const correction = (await incoming.next()).value!;
    messages.push(correction);
    yield correction;
    yield { type: 'result', subtype: 'success', result: 'Corrected', session_id: 'early', total_cost_usd: 0 } as SDKMessage;
  })(), {
    close() {},
    async accountInfo() {
      starting(); await gate;
      return { apiProvider: 'firstParty', tokenSource: 'claude.ai', apiKeySource: 'none' };
    },
  })) as unknown as typeof query;
  const executor = new ClaudeAgentExecutor({ query: fake });
  const running = executor.run({ requestId: 'starting', userPrompt: 'Start work' });
  try {
    await started;
    let settled = false;
    const correction = executor.steer('starting', 'Keep the original layout');
    void correction.then(() => { settled = true; }, () => { settled = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false);
    release();
    await correction;
    assert.equal((await running).text, 'Corrected');
    assert.equal(messages.length, 2);
    assert.equal(messages[1]!.priority, 'now');
    assert.deepEqual(messages[1]!.message.content, [{ type: 'text', text: 'Keep the original layout' }]);
  } finally { release(); await executor.interrupt('starting'); await executor.dispose(); await running.catch(() => {}); }
});

test('Claude keeps the turn open while sub-agents run and reports what they bring back', async () => {
  const account = { apiProvider: 'firstParty', tokenSource: 'claude.ai', apiKeySource: 'none' };
  const result = (text: string) => ({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: 's', total_cost_usd: 0 }) as SDKMessage;
  const tasks = (...ids: string[]) => ({ type: 'system', subtype: 'background_tasks_changed', session_id: 's',
    tasks: ids.map((id) => ({ task_id: id, task_type: 'agent', description: id, ...(id === 'watcher' ? { ambient: true } : {}) })) }) as unknown as SDKMessage;
  for (const reportsBack of [true, false]) {
    let closed = false;
    let inputEnded = false;
    const fakeQuery = ((args: Parameters<typeof query>[0]) => {
      const generator = (async function* (): AsyncGenerator<SDKMessage> {
        const iterator = (args.prompt as AsyncIterable<SDKUserMessage>)[Symbol.asyncIterator]();
        await iterator.next();
        yield tasks('research', 'watcher');
        yield result('Started the research.');
        assert.equal(closed, false, 'the query stays open while a sub-agent is live');
        yield tasks('watcher');
        if (reportsBack) { yield result('Here is what it found.'); return; }
        inputEnded = (await iterator.next()).done === true;
      })();
      return Object.assign(generator, { close() { closed = true; }, async accountInfo() { return account; } });
    }) as typeof query;
    const executor = new ClaudeAgentExecutor({ query: fakeQuery, backgroundGraceMs: 10 });
    const done = [];
    for await (const event of executor.runStream({ userPrompt: 'research this', requestId: 'turn' }))
      if (event.type === 'done') done.push(event.text);
    assert.deepEqual(done, [reportsBack ? 'Started the research.\n\nHere is what it found.' : 'Started the research.']);
    assert.equal(inputEnded, !reportsBack);
    assert.equal(closed, true);
  }
});

test('a notice about work an earlier turn left behind does not end the new Claude turn', async () => {
  const notice = (text: string) => ({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: 's',
    total_cost_usd: 0, origin: { kind: 'task-notification' } }) as unknown as SDKMessage;
  const answer = { type: 'result', subtype: 'success', is_error: false, result: 'The answer.', session_id: 's', total_cost_usd: 0 } as SDKMessage;
  const run = async (events: (echo: SDKMessage) => SDKMessage[]) => {
    const fakeQuery = ((args: Parameters<typeof query>[0]) => {
      const generator = (async function* (): AsyncGenerator<SDKMessage> {
        const iterator = (args.prompt as AsyncIterable<SDKUserMessage>)[Symbol.asyncIterator]();
        const sent = (await iterator.next()).value as SDKUserMessage;
        yield* events({ ...sent, isReplay: true } as SDKMessage);
        await iterator.next();
      })();
      return Object.assign(generator, { close() {}, async accountInfo() { return { apiProvider: 'firstParty', tokenSource: 'claude.ai', apiKeySource: 'none' }; } });
    }) as typeof query;
    const done = [];
    for await (const event of new ClaudeAgentExecutor({ query: fakeQuery, backgroundGraceMs: 10 }).runStream({ userPrompt: 'hi', resume: 's', requestId: 'turn' }))
      if (event.type === 'done') done.push(event.text);
    return done;
  };
  assert.deepEqual(await run(echo => [notice(''), echo, answer]), ['The answer.']);
  assert.deepEqual(await run(echo => [echo, notice(''), answer]), ['The answer.']);
  assert.deepEqual(await run(echo => [notice('The command was stopped.'), echo, answer]), ['The command was stopped.\n\nThe answer.']);
  // Claude can read the notice and the message together, and then this is the only result.
  assert.deepEqual(await run(echo => [echo, notice('Both answered.')]), ['Both answered.']);
  // No answer at all is a failure, not a blank reply.
  await assert.rejects(run(echo => [echo, notice('')]), /disconnected before completing/);
});

test('a task that is only ambient does not hold a Claude turn open', async () => {
  const fakeQuery = ((args: Parameters<typeof query>[0]) => {
    const generator = (async function* (): AsyncGenerator<SDKMessage> {
      await (args.prompt as AsyncIterable<SDKUserMessage>)[Symbol.asyncIterator]().next();
      yield { type: 'system', subtype: 'background_tasks_changed', session_id: 's',
        tasks: [{ task_id: 'w', task_type: 'monitor', description: 'w', ambient: true }] } as unknown as SDKMessage;
      yield { type: 'result', subtype: 'success', is_error: false, result: 'answer', session_id: 's', total_cost_usd: 0 } as SDKMessage;
      throw new Error('the turn should have ended at the result');
    })();
    return Object.assign(generator, { close() {}, async accountInfo() { return { apiProvider: 'firstParty', tokenSource: 'claude.ai', apiKeySource: 'none' }; } });
  }) as typeof query;
  const done = [];
  for await (const event of new ClaudeAgentExecutor({ query: fakeQuery }).runStream({ userPrompt: 'hi', requestId: 'turn' }))
    if (event.type === 'done') done.push(event.text);
  assert.deepEqual(done, ['answer']);
});

test('Claude validates the resolved account and rejects keys, missing login, and third-party backends', () => {
  requireClaudeSubscription({
    apiProvider: 'firstParty',
    tokenSource: 'claude.ai',
    apiKeySource: 'none',
  });
  for (const account of [
    { apiProvider: 'firstParty' as const, tokenSource: 'none' },
    {
      apiProvider: 'firstParty' as const,
      tokenSource: 'claude.ai',
      apiKeySource: 'apiKeyHelper',
    },
    { apiProvider: 'bedrock' as const },
    { apiProvider: 'gateway' as const },
  ])
    assert.throws(
      () => requireClaudeSubscription(account),
      /subscription authentication/,
    );
});

test('Claude normalizes native abort errors and timeouts while preserving other failures', async () => {
  for (const mode of ['interrupt', 'timeout', 'failure']) {
    let closed = false;
    const nativeError = new Error('Claude Code process aborted by user');
    const fakeQuery = ((args: Parameters<typeof query>[0]) => {
      const signal = args.options!.abortController!.signal;
      return Object.assign(
        (async function* (): AsyncGenerator<SDKMessage> {
          yield {
            type: 'stream_event',
            event: {
              type: 'content_block_delta',
              delta: { type: 'text_delta', text: 'working' },
            },
          } as SDKMessage;
          if (mode !== 'failure' && !signal.aborted)
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
          throw nativeError;
        })(),
        {
          async accountInfo() {
            return {
              apiProvider: 'firstParty',
              subscriptionType: 'Claude Max',
            };
          },
          close() {
            closed = true;
          },
        },
      );
    }) as typeof query;
    const executor = new ClaudeAgentExecutor({ query: fakeQuery });
    await assert.rejects(
      async () => {
        for await (const event of executor.runStream({
          userPrompt: 'start',
          requestId: mode,
          timeoutMs: mode === 'timeout' ? 10 : 1000,
        })) {
          if (event.type === 'delta' && mode === 'interrupt')
            assert.equal(await executor.interrupt(mode), true);
        }
      },
      (error: Error) =>
        mode === 'interrupt'
          ? error.name === 'AbortError'
          : mode === 'timeout'
            ? /timed out/.test(error.message)
            : error === nativeError,
    );
    assert.equal(closed, true);
    assert.equal(await executor.interrupt(mode), false);
  }
});

test('invalid resolved Claude authentication closes the query before the model loop starts', async () => {
  const timing: string[] = [];
  let iterated = false;
  let closed = false;
  const fakeQuery = (() =>
    Object.assign(
      (async function* () {
        iterated = true;
      })(),
      {
        async accountInfo() {
          return {
            apiProvider: 'firstParty',
            tokenSource: 'none',
            apiKeySource: 'apiKeyHelper',
          };
        },
        close() {
          closed = true;
        },
      },
    )) as unknown as typeof query;
  await assert.rejects(
    new ClaudeAgentExecutor({ query: fakeQuery }).run({
      userPrompt: 'do not send',
      onProviderTiming: stage => timing.push(stage),
    }),
    /subscription authentication/,
  );
  assert.deepEqual(timing, ['provider_setup_start']);
  assert.equal(iterated, false);
  assert.equal(closed, true);
});

test('Claude MCP discovery returns only status and counts without an inference prompt', async () => {
  for (const fail of [false, true]) {
    let closed = false;
    let incoming: AsyncIterable<SDKUserMessage> | undefined;
    const fakeQuery = ((args: Parameters<typeof query>[0]) => {
      incoming = args.prompt as AsyncIterable<SDKUserMessage>;
      assert.deepEqual(args.options?.settingSources, ['user', 'project', 'local']);
      return {
        async accountInfo() { return { apiProvider: 'firstParty', tokenSource: 'claude.ai' }; },
        async mcpServerStatus() {
          if (fail) throw new Error('Failed');
          return [{ name: 'lucidity', status: 'connected', tools: [{ name: 'one' }], config: { secret: 'hidden' } }];
        },
        close() { closed = true; },
        async return() { return { done: true, value: undefined }; },
      };
    }) as unknown as typeof query;
    const result = new ClaudeAgentExecutor({ query: fakeQuery }).mcpStatus({ cwd: '/repo', permissionMode: 'auto' });
    if (fail) await assert.rejects(result, /Failed/);
    else assert.deepEqual(await result, [{ name: 'lucidity', status: 'connected', toolCount: 1 }]);
    assert.ok(closed);
    assert.equal((await incoming![Symbol.asyncIterator]().next()).done, true);
  }
});

test('Claude discovery returns SDK metadata without a prompt and closes its child', async () => {
  let incoming: AsyncIterable<SDKUserMessage> | undefined;
  let closed = false;
  const fakeQuery = ((args: Parameters<typeof query>[0]) => {
    incoming = args.prompt as AsyncIterable<SDKUserMessage>;
    assert.equal(args.options?.strictMcpConfig, true);
    assert.deepEqual(args.options?.settingSources, []);
    return {
      async accountInfo() {
        return { apiProvider: 'firstParty', tokenSource: 'claude.ai' };
      },
      async supportedModels() {
        return [
          {
            value: 'future',
            resolvedModel: 'claude-future-9',
            displayName: 'Future 9',
            description: 'New',
            supportedEffortLevels: ['low', 'max'],
          },
          {
            value: 'fast',
            displayName: 'Fast',
            description: '',
            supportsEffort: false,
            supportedEffortLevels: ['high'],
          },
          {
            value: 'default',
            displayName: 'Default (recommended)',
            description: 'The current subscription default',
            resolvedModel: 'claude-future-9',
            supportedEffortLevels: ['low', 'max'],
          },
        ];
      },
      close() {
        closed = true;
      },
      async return() { return { done: true, value: undefined }; },
    };
  }) as unknown as typeof query;
  const models = await new ClaudeAgentExecutor({ query: fakeQuery }).models();
  assert.equal(models[0]?.resolvedId, 'claude-future-9');
  assert.deepEqual(models[0]?.efforts, ['low', 'max']);
  assert.deepEqual(models[1]?.efforts, []);
  assert.equal(models[0]?.isDefault, false);
  assert.equal(models[2]?.isDefault, true);
  assert.equal(models[2]?.resolvedId, 'claude-future-9');
  assert.equal(closed, true);
  // Ending the empty input queue must produce no user messages.
  const prompts = [];
  for await (const prompt of incoming!) prompts.push(prompt);
  assert.deepEqual(prompts, []);
});

test('Claude discovery rejects invalid authentication and closes on catalog failure', async () => {
  for (const tokenSource of ['none', 'claude.ai']) {
    let called = false;
    let closed = false;
    const fakeQuery = (() => ({
      async accountInfo() {
        return { apiProvider: 'firstParty', tokenSource };
      },
      async supportedModels() {
        called = true;
        throw new Error('Catalog unavailable');
      },
      close() {
        closed = true;
      },
      async return() { return { done: true, value: undefined }; },
    })) as unknown as typeof query;
    await assert.rejects(
      new ClaudeAgentExecutor({ query: fakeQuery }).models(),
      tokenSource === 'none'
        ? /subscription authentication/
        : /Catalog unavailable/,
    );
    assert.equal(called, tokenSource !== 'none');
    assert.equal(closed, true);
  }
});

test('Claude 5.6 dispatch uses exact catalog IDs and leaves adaptive thinking to Claude Code', async t => {
  const model = (value: string, resolvedModel: string, displayName: string, supportedEffortLevels: string[]) =>
    ({ value, resolvedModel, displayName, supportedEffortLevels, description: '' });
  const sonnet = model('sonnet', 'claude-sonnet-5-6', 'Sonnet', ['low', 'medium', 'high', 'xhigh', 'max']);
  const opus = model('opus', 'claude-opus-5-6', 'Opus', ['low', 'medium', 'high', 'xhigh', 'max']);
  const previous = model('claude-sonnet-5-5', 'claude-sonnet-5-5', 'Sonnet 5.5', ['low', 'high']);
  let available = [sonnet, opus, previous];
  const dispatched: (string | undefined)[][] = [];
  const fakeQuery = (({ prompt, options }: Parameters<typeof query>[0]) => Object.assign((async function* () {
    // A discovery query never iterates this generator or feeds a message.
    assert.ok(!(await (prompt as AsyncIterable<SDKUserMessage>)[Symbol.asyncIterator]().next()).done);
    assert.equal(options?.thinking, undefined);
    assert.equal(options?.maxThinkingTokens, undefined);
    dispatched.push([options?.model, options?.effort]);
    yield { type: 'result', subtype: 'success', result: 'fixture', session_id: 'native', total_cost_usd: 0 } as SDKMessage;
  })(), {
    async accountInfo() { return { apiProvider: 'firstParty', tokenSource: 'claude.ai' }; },
    async supportedModels() { return available; },
    close() {},
  })) as unknown as typeof query;
  const claude = new ClaudeAgentExecutor({ query: fakeQuery });
  t.after(() => claude.dispose());
  const router = new ProviderRouter({ claude, codex: { name: 'unused', run: async () => assert.fail('unexpected fallback') } },
    () => ({ provider: 'claude' }), {
      loadout: () => [{ provider: 'claude', selection: 'family', model: 'sonnet', effort: 'high' }],
    });
  const send = (model: string, effort: 'auto' | 'low' | 'max') => router.run({
    userPrompt: 'Fixture turn', noTools: true, modelPreferences: { provider: 'claude', model, effort },
  });
  const models = await claude.models();
  assert.deepEqual(models.map(item => [item.id, item.resolvedId, item.efforts]),
    available.map(item => [item.value, item.resolvedModel, item.supportedEffortLevels]));
  const automatic = await router.run({ userPrompt: 'Fixture turn', noTools: true });
  assert.equal(decodeSession(automatic.sessionId!).model, sonnet.resolvedModel);
  assert.deepEqual(models.map(item => item.label), ['Sonnet 5.6', 'Opus 5.6', 'Sonnet 5.5']);
  await send(sonnet.resolvedModel, 'auto');
  await send('opus', 'max');
  await send(previous.value, 'low');
  available = [{ ...sonnet, supportedEffortLevels: ['low', 'high'] }, previous];
  await assert.rejects(send(sonnet.resolvedModel, 'max'), /saved effort is unavailable/);
  await assert.rejects(send(opus.resolvedModel, 'auto'), /saved model .* unavailable/);
  assert.deepEqual(dispatched, [[sonnet.resolvedModel, 'high'], [sonnet.resolvedModel, undefined],
    [opus.resolvedModel, 'max'], [previous.resolvedModel, 'low']]);
});

test('saved subscription logins omit token sources; API and ambiguous auth still fail closed', () => {
  for (const subscriptionType of [
    'Claude Pro',
    'Claude Max',
    'Claude Team',
    'Claude Enterprise',
    'Claude Ultra',
  ])
    requireClaudeSubscription({ apiProvider: 'firstParty', subscriptionType });
  requireClaudeSubscription({
    apiProvider: 'firstParty',
    tokenSource: 'CLAUDE_CODE_OAUTH_TOKEN',
  });
  for (const account of [
    { apiProvider: 'firstParty' as const },
    { apiProvider: 'firstParty' as const, subscriptionType: 'Claude API' },
    { apiProvider: 'firstParty' as const, subscriptionType: 'Claude' },
    { apiProvider: 'bedrock' as const, subscriptionType: 'Claude Ultra' },
    { apiProvider: 'firstParty' as const, tokenSource: 'anthropic-profile' },
    {
      apiProvider: 'firstParty' as const,
      subscriptionType: 'Claude Max',
      tokenSource: 'none',
    },
    {
      apiProvider: 'firstParty' as const,
      subscriptionType: 'Claude Max',
      apiKeySource: 'apiKeyHelper',
    },
    {
      apiProvider: 'firstParty' as const,
      subscriptionType: 'Claude Max',
      tokenSource: 'apiKeyHelper',
      apiKeySource: 'apiKeyHelper',
    },
  ])
    assert.throws(
      () => requireClaudeSubscription(account),
      /subscription authentication/,
    );
});

test('automation source policy excludes native writes, web and inherited hooks unless selected', () => {
  const options = claudeAgentOptions({
    userPrompt: 'Review project',
    permissionMode: 'plan',
    readTools: ['Read', 'Glob', 'Grep'],
  });
  assert.deepEqual(options.tools, ['Read', 'Glob', 'Grep']);
  assert.deepEqual(options.settingSources, []);
  assert.ok(options.allowedTools?.includes('Read'));
  assert.ok(!options.allowedTools?.includes('Bash'));
  assert.ok(!options.allowedTools?.includes('WebSearch'));
});

function commandQuery(
  events: unknown[],
  received: SDKUserMessage[],
  commands = [
    { name: 'compact', description: 'Compact', argumentHint: 'instructions' },
    {
      name: 'clear',
      description: 'Clear',
      argumentHint: '[name]',
      aliases: ['reset'],
    },
    { name: 'context', description: 'Context', argumentHint: '' },
    { name: 'usage', description: 'Usage', argumentHint: '' },
    { name: 'theme', description: 'Terminal theme', argumentHint: '' },
    { name: 'model', description: 'Model', argumentHint: '<model>' },
    { name: '__remote-workflow', description: 'Internal', argumentHint: '' },
    { name: 'verify', description: 'Verify code', argumentHint: '' },
    { name: 'project:Audit_tests', description: 'Audit tests', argumentHint: '<scope>', aliases: ['audit'] },
  ],
): typeof query {
  return ((args: Parameters<typeof query>[0]) =>
    Object.assign(
      (async function* () {
        const input = (args.prompt as AsyncIterable<SDKUserMessage>)[
          Symbol.asyncIterator
        ]();
        received.push((await input.next()).value!);
        for (const event of events) yield event;
      })(),
      {
        close() {},
        async accountInfo() {
          return { apiProvider: 'firstParty', tokenSource: 'claude.ai' };
        },
        async supportedCommands() {
          return commands;
        },
      },
    )) as typeof query;
}

test('Claude discovers supported conversation commands without sending a prompt', async () => {
  const received: SDKUserMessage[] = [];
  const executor = new ClaudeAgentExecutor({
    query: commandQuery([], received),
  });
  const commands = await executor.commands();
  assert.deepEqual(
    commands.map((c) => c.name),
    ['compact', 'clear', 'context', 'usage', 'verify', 'project:Audit_tests'],
  );
  assert.equal(commands.find((c) => c.name === 'clear')?.clearsContext, true);
  assert.equal(received.length, 0);
});

test('Claude clear preserves the reset session ID and reports a useful result', async () => {
  const received: SDKUserMessage[] = [];
  const executor = new ClaudeAgentExecutor({
    query: commandQuery(
      [
        { type: 'conversation_reset', session_id: 'old' },
        { type: 'system', subtype: 'init', session_id: 'new' },
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: '',
          session_id: 'new',
        },
      ],
      received,
    ),
  });
  const events = [];
  for await (const event of executor.runStream({
    userPrompt: '/RESET',
    resume: 'old',
  }))
    events.push(event);
  const done = events.at(-1)!;
  assert.deepEqual(received[0]?.message.content, [
    { type: 'text', text: '/clear' },
  ]);
  assert.equal(done.type, 'done');
  if (done.type === 'done') {
    assert.equal(done.sessionId, 'new');
    assert.match(done.text, /Context cleared/);
  }
  assert.deepEqual(
    events.filter((e) => e.type === 'tool_call').map((e) => e.name),
    ['/clear', '/clear'],
  );
});

test('Claude local command output is retained and empty compaction is not reported as success', async () => {
  const executor = new ClaudeAgentExecutor({
    query: commandQuery(
      [
        {
          type: 'system',
          subtype: 'local_command_output',
          content: 'Usage details',
          session_id: 's',
        },
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: '',
          session_id: 's',
        },
      ],
      [],
    ),
  });
  assert.equal(
    (await executor.run({ userPrompt: '/usage', resume: 's' })).text,
    'Usage details',
  );
  const noCompact = new ClaudeAgentExecutor({
    query: commandQuery(
      [
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'Not enough messages to compact.',
          session_id: 's',
        },
      ],
      [],
    ),
  });
  assert.equal(
    (await noCompact.run({ userPrompt: '/compact', resume: 's' })).text,
    'Not enough messages to compact.',
  );
});

test('Claude rejects unavailable commands and attachments without sending them to the model', async () => {
  const received: SDKUserMessage[] = [];
  const executor = new ClaudeAgentExecutor({
    query: commandQuery([], received),
  });
  await assert.rejects(
    executor.run({ userPrompt: '/theme', resume: 's' }),
    /not supported/,
  );
  await assert.rejects(
    executor.run({ userPrompt: '/compact' }),
    /Start a conversation/,
  );
  await assert.rejects(
    executor.run({ userPrompt: '/model next', resume: 's' }),
    /not supported/,
  );
  await assert.rejects(
    executor.run({
      userPrompt: '/compact',
      resume: 's',
      images: [{ mediaType: 'image/png', dataBase64: 'abc' }],
    }),
    /without image/,
  );
  assert.equal(received.length, 0);
});


test('Claude dispatches discovered skills and aliases with arguments without a model fallback', async () => {
  for (const prompt of ['/AUDIT src/tests', '/verify check the login flow', '/clear Vacation']) {
    const received: SDKUserMessage[] = [];
    const executor = new ClaudeAgentExecutor({ query: commandQuery([
      { type: 'result', subtype: 'success', is_error: false, result: 'Completed', session_id: 's' },
    ], received) });
    const result = await executor.run({ userPrompt: prompt, resume: 's' });
    assert.equal(result.text, 'Completed');
    assert.deepEqual(received[0]?.message.content, [{ type: 'text', text:
      prompt.startsWith('/AUDIT') ? '/project:Audit_tests src/tests' : prompt }]);
  }
});

test('Claude discovery uses the same project settings and MCP scope as execution', async () => {
  let options: Parameters<typeof query>[0]['options'];
  const fake = commandQuery([], []);
  const executor = new ClaudeAgentExecutor({ query: ((args) => {
    options = args.options;
    return fake(args);
  }) as typeof query });
  await executor.commands({ cwd: '/checkout', permissionMode: 'auto' });
  assert.equal(options?.cwd, '/checkout');
  assert.deepEqual(options?.settingSources, ['user', 'project', 'local']);
});

test('Claude command failures retain their reason and silent successes have a receipt', async () => {
  const failed = new ClaudeAgentExecutor({ query: commandQuery([
    { type: 'result', subtype: 'error_max_turns', is_error: true, errors: ['Review reached its turn limit.'], session_id: 's' },
  ], []) });
  await assert.rejects(failed.run({ userPrompt: '/verify', resume: 's' }), /Review reached its turn limit/);
  const silent = new ClaudeAgentExecutor({ query: commandQuery([
    { type: 'result', subtype: 'success', is_error: false, result: '', session_id: 's' },
  ], []) });
  assert.equal((await silent.run({ userPrompt: '/verify', resume: 's' })).text, '/verify completed.');
});

test('structured interpretation uses the structured result and rejects a missing result', async () => {
  const schema = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false };
  const result = { title: 'Clean my room' };
  for (const present of [true, false]) {
    const fakeQuery = ((args: Parameters<typeof query>[0]) => {
      assert.deepEqual(args.options?.outputFormat, { type: 'json_schema', schema });
      assert.deepEqual(args.options?.tools, []);
      return Object.assign((async function* () {
        yield { type: 'result', subtype: 'success', is_error: false, result: 'unstructured prose',
          session_id: 'structured-test', ...(present ? { structured_output: result } : {}) };
      })(), { accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai' }), close() {} });
    }) as unknown as typeof query;
    const request = new ClaudeAgentExecutor({ query: fakeQuery }).run({ userPrompt: 'Clean my room', noTools: true, outputSchema: schema });
    if (present) assert.deepEqual(JSON.parse((await request).text), result);
    else await assert.rejects(request, /structured result/);
  }
});


test('Claude execution failures preserve native details without inventing an account failure', async () => {
  const executor = new ClaudeAgentExecutor({ query: commandQuery([
    { type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['Workspace is locked'], session_id: 's' } as SDKMessage,
  ], []) });
  await assert.rejects(executor.run({ userPrompt: 'work' }), /^Error: Workspace is locked$/);
});

test('Claude awaits the query cleanup, not just the message iterator ending', async () => {
  let release!: () => void;
  const exit = new Promise<void>((resolve) => { release = resolve; });
  let closing = false;
  const fakeQuery = (() => ({
    accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai' }),
    async *[Symbol.asyncIterator]() {
      yield { type: 'result', subtype: 'success', is_error: false, result: 'complete', session_id: 's' };
    },
    close() { closing = true; },
    async return() { await exit; return { done: true, value: undefined }; },
  })) as unknown as typeof query;
  const executor = new ClaudeAgentExecutor({ query: fakeQuery, sessionRetention: { maxIdleSessions: 0 } });
  let finished = false;
  const result = executor.run({ userPrompt: 'work' }).then(() => { finished = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closing, true);
  assert.equal(finished, false);
  let disposed = false;
  const disposal = executor.dispose().then(() => { disposed = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(disposed, false);
  release();
  await Promise.all([result, disposal]);
  assert.equal(finished, true);
  assert.equal(disposed, true);
});

test('Claude declares the absence of native terminal history without opening a query', async () => {
  const executor = new ClaudeAgentExecutor({ query: (() => { throw new Error('must not execute'); }) as typeof query });
  assert.equal(executor.recoveryCapability, 'completion-receipt');
  assert.equal((await executor.inspect()).status, 'unsupported');
});
test('shared answers exclude private settings, memory, tools and resumed sessions', () => {
  const options = claudeAgentOptions({ userPrompt: 'Shared question', systemPrompt: 'Shared instructions', noTools: true, isolateContext: true });
  assert.equal(options.systemPrompt, 'Shared instructions');
  assert.equal(options.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');
  assert.equal(options.persistSession, false);
  assert.deepEqual(options.settingSources, []);
  assert.deepEqual(options.tools, []);
  assert.deepEqual(options.mcpServers, {});
  assert.throws(() => claudeAgentOptions({ userPrompt: 'x', noTools: true, isolateContext: true, resume: 'private' }));
});

test('isolated shared requests expose all explicit MCP tools, including deletes, without native tools', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-shared-mcp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configPath = join(dir, 'mcp.json');
  const lucidity = { command: process.execPath, args: ['/fixture/mcp.js'] };
  writeFileSync(configPath, JSON.stringify({ mcpServers: { lucidity } }));
  const input = { userPrompt: 'Delete the specified task', isolateContext: true,
    mcp: { configPath, allowedTools: ['mcp__lucidity__*'] } };
  const options = claudeAgentOptions(input);
  assert.deepEqual(options.mcpServers, { lucidity });
  assert.deepEqual(options.allowedTools, ['mcp__lucidity__*']);
  assert.ok(!options.disallowedTools?.includes('mcp__lucidity__delete_task'));
  assert.deepEqual(options.tools, []);
  assert.deepEqual(options.settingSources, []);
  assert.equal(options.strictMcpConfig, true);
  assert.equal(options.persistSession, false);
  assert.equal(options.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');
  assert.throws(() => claudeAgentOptions({ ...input, resume: 'private' }));
  assert.throws(() => claudeAgentOptions({ ...input, permissionMode: 'auto' }));
  assert.throws(() => claudeAgentOptions({ ...input, readTools: ['Read'] }));
  assert.throws(() => claudeAgentOptions({ ...input, allowedTools: ['Bash'] }));
});

test('Claude reports automatic compaction and clears it on boundary or failure status', async () => {
  const fake = (() => Object.assign((async function* () {
    for (const message of [
      { type: 'system', subtype: 'status', status: 'compacting' },
      { type: 'system', subtype: 'status', status: 'compacting' },
      { type: 'system', subtype: 'compact_boundary' },
      { type: 'system', subtype: 'status', status: null },
      { type: 'system', subtype: 'status', status: 'compacting' },
      { type: 'system', subtype: 'status', status: null, compact_result: 'failed' },
      { type: 'result', subtype: 'success', result: 'Done', session_id: 's', total_cost_usd: 0 },
    ]) yield message as SDKMessage;
  })(), { close() {}, accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai', apiKeySource: 'none' }) })) as unknown as typeof query;
  const events = [];
  for await (const event of new ClaudeAgentExecutor({ query: fake }).runStream({ userPrompt: 'Continue' })) events.push(event);
  assert.deepEqual(events.filter(e => e.type === 'compaction'), [
    { type: 'compaction', phase: 'start' }, { type: 'compaction', phase: 'end' },
    { type: 'compaction', phase: 'start' }, { type: 'compaction', phase: 'end' },
  ]);
});

test('Claude execution confirmation uses SDK init model and leaves unreported effort unknown', async () => {
  const reports: any[] = [];
  const timing: string[] = [];
  const fake = (() => Object.assign((async function* () {
    yield { type: 'system', subtype: 'init', session_id: 'fixture', model: 'reported-model' } as SDKMessage;
    yield { type: 'result', subtype: 'success', result: 'Done', session_id: 'fixture', total_cost_usd: 0 } as SDKMessage;
  })(), { close() {}, accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai', apiKeySource: 'none' }) })) as unknown as typeof query;
  for await (const _ of new ClaudeAgentExecutor({ query: fake }).runStream({ userPrompt: 'Do it', model: 'alias', effort: 'high', onExecutionSettings: r => reports.push(r), onProviderTiming: stage => timing.push(stage) })) {}
  assert.deepEqual(timing, ['provider_setup_start', 'provider_ready', 'inference_dispatch']);
  assert.equal(reports[0].settings.model, null);
  assert.equal(reports.at(-1).settings.model, 'reported-model');
  assert.equal(reports.at(-1).settings.effort, null);
  assert.equal(reports.at(-1).evidence, 'system-init');
});

/** A turn that ends in an API error, shaped as SDK 0.3.346 sent it. */
function apiFailure(error: SDKAssistantMessageError, text: string, status: number | null = null) {
  return (() => Object.assign((async function* () {
    yield { type: 'assistant', error, message: { content: [{ type: 'text', text }] } } as SDKMessage;
    yield { type: 'result', subtype: 'success', is_error: true, api_error_status: status, result: text,
      terminal_reason: 'api_error', session_id: 's', total_cost_usd: 0 } as SDKMessage;
  })(), { close() {}, accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai' }) })) as unknown as typeof query;
}

test('a turn that never reached Claude is a connection error, not a busy one', async () => {
  // Captured against a local server that breaks the TLS handshake and against an unresolvable host.
  for (const text of ['API Error: Unable to connect to API (EPROTO)',
    'API Error: Can\'t reach the API server \u2014 check your internet or DNS (ENOTFOUND)']) {
    await assert.rejects(new ClaudeAgentExecutor({ query: apiFailure('server_error', text) }).run({ userPrompt: 'hi' }),
      (error) => error instanceof ProviderError && error.kind === 'connection' && error.provider === 'claude' && error.message === text);
  }
});

test('Claude errors that came back from the API keep their kinds', async () => {
  for (const [error, text, status, kind] of [
    ['server_error', 'API Error: 500 {"type":"error","error":{"type":"api_error"}}', 500, 'busy'],
    ['overloaded', 'API Error: Overloaded', 529, 'busy'],
    ['rate_limit', 'API Error: 429 rate limited', 429, 'usage_limit'],
    ['authentication_failed', 'Failed to authenticate: this login reached its time limit', 401, 'sign_in'],
  ] as const)
    await assert.rejects(new ClaudeAgentExecutor({ query: apiFailure(error, text, status) }).run({ userPrompt: 'hi' }),
      (failure) => failure instanceof ProviderError && failure.kind === kind);
});

test('network codes only count when no response came back', () => {
  for (const code of ['EPROTO', 'ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN'])
    assert.equal(claudeErrorKind('server_error', `API Error: Unable to connect to API (${code})`), 'connection');
  assert.equal(claudeErrorKind(undefined, 'API Error: Unable to connect to API (EPROTO)'), 'connection');
  assert.equal(claudeErrorKind('overloaded', 'mentions (ECONNRESET) in passing'), 'busy');
  assert.equal(claudeErrorKind('server_error', 'API Error: 500 internal error'), 'busy');
  assert.equal(claudeErrorKind('server_error'), 'busy');
  assert.equal(claudeErrorKind('unknown', 'something else'), undefined);
});

function waitingFake() {
  const state = { factories: 0, closed: 0, send: (_: SDKMessage) => {} };
  const fake = ((args: Parameters<typeof query>[0]) => {
    state.factories++;
    const events: SDKMessage[] = [];
    let wake: (() => void) | undefined, done = false;
    state.send = (event) => { events.push(event); wake?.(); };
    // Echo each prompt the way the CLI does, so the turn knows it was taken.
    void (async () => {
      for await (const prompt of args.prompt as AsyncIterable<SDKUserMessage>)
        state.send({ type: 'user', uuid: prompt.uuid, parent_tool_use_id: null, message: { role: 'user', content: '' } } as unknown as SDKMessage);
    })();
    const generator = (async function* () {
      for (;;) {
        while (events.length) yield events.shift()!;
        if (done) return;
        await new Promise<void>((resolve) => { wake = resolve; });
      }
    })();
    return Object.assign(generator, { close() { state.closed++; done = true; wake?.(); },
      accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai', apiKeySource: 'none' }) });
  }) as unknown as typeof query;
  return { state, fake };
}
const reply = (text: string, cost: number, origin?: string) => ({ type: 'result', subtype: 'success', is_error: false, result: text,
  session_id: 's', total_cost_usd: cost, ...(origin ? { origin: { kind: origin } } : {}) }) as unknown as SDKMessage;
const jobs = (count: number) => ({ type: 'system', subtype: 'background_tasks_changed', session_id: 's',
  tasks: Array.from({ length: count }, (_, i) => ({ task_id: `t${i}`, task_type: 'local_bash', description: 'job' })) }) as unknown as SDKMessage;
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test('a waiting turn can be released and the next turn takes over its running job', async () => {
  const { state, fake } = waitingFake();
  const executor = new ClaudeAgentExecutor({ query: fake });
  const waits: (BackgroundRelease | undefined)[] = [];
  const turn = (input: { userPrompt: string; resume?: string; appendedPrompt?: string }) => executor.run({ cwd: '/w', permissionMode: 'auto',
    userPrompt: input.userPrompt, resume: input.resume, systemPrompt: input.appendedPrompt, onBackgroundWait: (release) => waits.push(release) });

  const first = turn({ userPrompt: 'start the upload' });
  await tick();
  state.send(jobs(1));
  state.send(reply('Uploading.', 1));
  await tick();
  assert.equal(waits.length, 1);
  const stopJobs = waits[0]!();
  assert(stopJobs);
  assert.deepEqual(await first, { type: 'done', text: 'Uploading.', sessionId: 's', costUsd: 1 });
  assert.equal(state.closed, 0);
  assert.equal(waits.at(-1), undefined);
  assert.equal(waits[0]!(), false);

  // Different per-turn options must not cost the job its process.
  const second = turn({ userPrompt: 'what is 2+2?', resume: 's', appendedPrompt: 'changed' });
  await tick();
  stopJobs();
  assert.equal(state.closed, 0, 'jobs a turn has taken over are left to that turn');
  state.send(reply('4', 1.5));
  await tick();
  const offered = waits.at(-1);
  assert(offered, 'the inherited job should keep the next turn waiting');
  // Claude starts reporting on its own, so it is busy again and cannot be released.
  state.send({ type: 'system', subtype: 'init', session_id: 's' } as unknown as SDKMessage);
  await tick();
  assert.equal(offered(), false);
  state.send(jobs(0));
  state.send(reply('Upload finished.', 1.75, 'task-notification'));
  assert.deepEqual(await second, { type: 'done', text: '4\n\nUpload finished.', sessionId: 's', costUsd: 0.75 });
  assert.equal(state.factories, 1);
  await executor.dispose();
});

test('a released job is stopped with the turn that was taking over, or with the computer', async () => {
  for (const end of ['stop', 'stop before the provider', 'dispose'] as const) {
    const { state, fake } = waitingFake();
    const executor = new ClaudeAgentExecutor({ query: fake });
    let stopJobs: false | (() => void) = false;
    const first = executor.run({ userPrompt: 'start', cwd: '/w', onBackgroundWait: (release) => release && setImmediate(() => { stopJobs = release(); }) });
    await tick();
    state.send(jobs(1));
    state.send(reply('Started.', 0));
    await first;
    assert.equal(state.closed, 0);
    if (end === 'stop') await assert.rejects(executor.run({ userPrompt: 'next', cwd: '/w', resume: 's', signal: AbortSignal.abort() }));
    else if (end === 'dispose') await executor.dispose();
    else (stopJobs as unknown as () => void)();
    await tick();
    assert.equal(state.closed, 1, end);
    await executor.dispose();
  }
});
