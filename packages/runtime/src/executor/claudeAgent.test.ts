import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type {
  query,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import {
  ClaudeAgentExecutor,
  claudeAgentOptions,
  requireClaudeSubscription,
} from './claudeAgent.js';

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
        subtype: 'success',
        is_error: false,
        result: 'original',
        session_id: 's',
        total_cost_usd: 0,
      } as SDKMessage;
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
    if (event.type === 'delta') await executor.steer('turn', 'use SwiftUI');
  }
  assert.equal(received?.priority, 'now');
  assert.deepEqual(
    events.filter((event) => event.type === 'done').map((event) => event.text),
    ['corrected'],
  );
  await assert.rejects(executor.steer('turn', 'too late'), /no longer running/);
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
    }),
    /subscription authentication/,
  );
  assert.equal(iterated, false);
  assert.equal(closed, true);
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

test('saved subscription logins omit token sources; API and ambiguous auth still fail closed', () => {
  for (const subscriptionType of [
    'Claude Pro',
    'Claude Max',
    'Claude Team',
    'Claude Enterprise',
  ])
    requireClaudeSubscription({ apiProvider: 'firstParty', subscriptionType });
  requireClaudeSubscription({
    apiProvider: 'firstParty',
    tokenSource: 'CLAUDE_CODE_OAUTH_TOKEN',
  });
  for (const account of [
    { apiProvider: 'firstParty' as const },
    { apiProvider: 'firstParty' as const, subscriptionType: 'Claude API' },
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
