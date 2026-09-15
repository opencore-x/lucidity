import test from 'node:test';
import assert from 'node:assert/strict';
import { createLucidHarness } from './index.js';
import type {
  AgentExecutor,
  ExecutorRunInput,
  ExecutorStreamEvent,
} from '../executor/types.js';
import type { JournalSource } from './types.js';

/** A fake executor that records the last input and returns canned output. */
function fakeExecutor(replyText = 'reply'): AgentExecutor & { last?: ExecutorRunInput } {
  const self: AgentExecutor & { last?: ExecutorRunInput } = {
    name: 'fake',
    async run(input) {
      self.last = input;
      return { text: replyText, sessionId: 's1', costUsd: 0.001 };
    },
    async *runStream(input) {
      self.last = input;
      const events: ExecutorStreamEvent[] = [
        { type: 'delta', text: 'hi' },
        { type: 'done', text: 'hi there', sessionId: 's1' },
      ];
      for (const e of events) yield e;
    },
  };
  return self;
}

const PERSONA = 'You are Lucid, a calm personal agent.';

test('ask: builds the chat system prompt (persona woven in) and executes', async () => {
  const exec = fakeExecutor();
  const harness = createLucidHarness({ executor: exec, persona: PERSONA });

  const reply = await harness.ask({
    user: { name: 'Ankit' },
    prompt: 'what now?',
  });

  assert.equal(reply.text, 'reply');
  assert.equal(exec.last?.userPrompt, 'what now?');
  assert.ok(
    exec.last?.systemPrompt?.includes(PERSONA),
    'persona is in the system prompt',
  );
  assert.ok(
    exec.last?.systemPrompt?.includes('Ankit'),
    'user name is in the system prompt',
  );
});

test('briefing: builds the briefing prompt from tasks and executes', async () => {
  const exec = fakeExecutor();
  const harness = createLucidHarness({ executor: exec, persona: PERSONA });

  const reply = await harness.briefing({
    user: { name: 'Ankit', email: 'a@b.co' },
    tasks: [],
    now: new Date('2026-06-29T09:00:00Z'),
  });

  assert.equal(reply.costUsd, 0.001);
  assert.ok(exec.last?.systemPrompt && exec.last.systemPrompt.length > 0);
  assert.ok(exec.last?.userPrompt && exec.last.userPrompt.length > 0);
});

test('askStream: streams executor events through the seam', async () => {
  const exec = fakeExecutor();
  const harness = createLucidHarness({ executor: exec, persona: PERSONA });

  const seen: string[] = [];
  for await (const evt of harness.askStream({
    user: { name: 'Ankit' },
    prompt: 'hi',
  })) {
    seen.push(evt.type);
  }
  assert.deepEqual(seen, ['delta', 'done']);
});

test('attentionBoard: turns model-authored emphasis and icons into portable card runs', async () => {
  const exec = fakeExecutor('[WORK] Your [icon:arrow] **next release** is close.');
  const harness = createLucidHarness({ executor: exec, persona: PERSONA });
  const reply = await harness.attentionBoard({
    user: { name: 'Ankit', email: 'a@b.co' },
    tasks: [],
    now: new Date('2026-09-15T09:00:00Z'),
  });
  assert.match(exec.last!.userPrompt, /\*\*double stars\*\*/);
  assert.match(exec.last!.userPrompt, /\[icon:name\]/);
  assert.equal(reply.boards[0]?.text, 'Your next release is close.');
  assert.deepEqual(reply.boards[0]?.segments, [
    { text: 'Your ', emphasis: false },
    { symbol: 'arrow' },
    { text: 'next release', emphasis: true },
    { text: ' is close.', emphasis: false },
  ]);
});

test('journal: delegates to the configured source', async () => {
  const source: JournalSource = {
    async read(query) {
      return {
        entries: [
          {
            id: 'r1',
            kind: 'briefing',
            title: 'Today',
            body: '...',
            createdAt: '2026-06-29T08:00:00Z',
          },
        ],
        nextBefore: query.before,
      };
    },
  };
  const harness = createLucidHarness({
    executor: fakeExecutor(),
    persona: PERSONA,
    journalSource: source,
  });

  const result = await harness.journal({ limit: 10 });
  assert.equal(result.entries.length, 1);
});

test('journal: throws when no source is configured', async () => {
  const harness = createLucidHarness({
    executor: fakeExecutor(),
    persona: PERSONA,
  });
  await assert.rejects(() => harness.journal(), /no journal source/i);
});

test('askStream: throws if the executor cannot stream', () => {
  const nonStreaming: AgentExecutor = {
    name: 'buffered-only',
    async run() {
      return { text: 'x' };
    },
  };
  const harness = createLucidHarness({
    executor: nonStreaming,
    persona: PERSONA,
  });
  assert.throws(
    () => harness.askStream({ user: { name: 'Ankit' }, prompt: 'hi' }),
    /does not support streaming/i,
  );
});

test('ask + askStream forward the MCP wiring to the executor (GitHub #98)', async () => {
  const exec = fakeExecutor();
  const mcp = {
    configPath: '/tmp/mcp.json',
    allowedTools: ['mcp__lucidity__*'],
  };
  const harness = createLucidHarness({
    executor: exec,
    persona: PERSONA,
    mcp,
    capabilities: { tasks: true, memory: true },
  });

  await harness.ask({ user: { name: 'Ankit' }, prompt: 'do it' });
  assert.deepEqual(exec.last?.mcp, mcp, 'ask passes mcp to the executor');

  for await (const _ of harness.askStream({
    user: { name: 'Ankit' },
    prompt: 'do it',
  }))
    void _;
  assert.deepEqual(exec.last?.mcp, mcp, 'askStream passes mcp to the executor');
});

test('ask + askStream forward the Puny God shell wiring; the system prompt says so (task #330)', async () => {
  const exec = fakeExecutor();
  const agent = {
    permissionMode: 'auto' as const,
    cwd: '/Users/ankit/Projects',
  };
  const harness = createLucidHarness({
    executor: exec,
    persona: PERSONA,
    agent,
  });

  await harness.ask({ user: { name: 'Ankit' }, prompt: 'run the tests' });
  assert.equal(exec.last?.permissionMode, 'auto', 'ask passes permissionMode');
  assert.equal(exec.last?.cwd, '/Users/ankit/Projects', 'ask passes cwd');
  assert.match(exec.last?.systemPrompt ?? '', /run shell commands/i);

  for await (const _ of harness.askStream({
    user: { name: 'Ankit' },
    prompt: 'go',
  }))
    void _;
  assert.equal(
    exec.last?.permissionMode,
    'auto',
    'askStream passes permissionMode',
  );
  assert.equal(exec.last?.cwd, '/Users/ankit/Projects', 'askStream passes cwd');
});

test('briefing never gets the shell wiring — cron stays tool-less even with Puny God on', async () => {
  const exec = fakeExecutor();
  const agent = { permissionMode: 'bypassPermissions' as const, cwd: '/wd' };
  const harness = createLucidHarness({
    executor: exec,
    persona: PERSONA,
    agent,
  });

  await harness.briefing({
    user: { name: 'Ankit', email: 'a@b.co' },
    tasks: [],
    now: new Date('2026-06-29T09:00:00Z'),
  });
  assert.equal(
    exec.last?.permissionMode,
    undefined,
    'briefing gets no permissionMode',
  );
  assert.equal(exec.last?.cwd, undefined, 'briefing gets no cwd');
});

test('ask: no agent wiring → no permissionMode/cwd (the caged default)', async () => {
  const exec = fakeExecutor();
  const harness = createLucidHarness({ executor: exec, persona: PERSONA });
  await harness.ask({ user: { name: 'Ankit' }, prompt: 'hi' });
  assert.equal(exec.last?.permissionMode, undefined);
  assert.equal(exec.last?.cwd, undefined);
});

test('ask: system prompt is honest — describes tools when wired, none when not', async () => {
  const withTools = fakeExecutor();
  const h1 = createLucidHarness({
    executor: withTools,
    persona: PERSONA,
    mcp: { configPath: 'x' },
    capabilities: { tasks: true, memory: true },
  });
  await h1.ask({ user: { name: 'Ankit' }, prompt: 'hi' });
  assert.match(withTools.last?.systemPrompt ?? '', /live tools/i);
  assert.match(withTools.last?.systemPrompt ?? '', /long-term memory/i);

  const noTools = fakeExecutor();
  const h2 = createLucidHarness({ executor: noTools, persona: PERSONA });
  await h2.ask({ user: { name: 'Ankit' }, prompt: 'hi' });
  assert.match(noTools.last?.systemPrompt ?? '', /no tools/i);
  assert.equal(noTools.last?.mcp, undefined);
});
