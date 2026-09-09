import test from 'node:test';
import assert from 'node:assert/strict';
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
