import test from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { CodexExecutor, codexRunConfig } from './codex.js';
import { AsyncQueue } from './asyncQueue.js';
import { CodexAccountLookupError, CodexRpcError, type CodexConnection, type RpcMessage } from './codexRpc.js';
import type { ExecutorRunInput } from './types.js';

test('explicit remote design MCP maps HTTP auth and tool scopes without enabling inherited servers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-design-mcp-'));
  try {
    const configPath = join(dir, 'mcp.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        mcpServers: {
          figma: {
            type: 'http',
            url: 'https://mcp.figma.com/mcp',
            headers: { Authorization: 'Bearer test-token' },
          },
        },
      }),
    );
    const config = codexRunConfig(
      {
        userPrompt: 'Design cards',
        mcp: {
          configPath,
          allowedTools: ['mcp__figma__get_screenshot', 'mcp__figma__use_figma'],
        },
      },
      { mcp_servers: { personal: { command: 'other-server' } } },
    );
    assert.deepEqual(config.mcp_servers, {
      personal: { command: 'other-server', enabled: false },
      figma: {
        url: 'https://mcp.figma.com/mcp',
        http_headers: { Authorization: 'Bearer test-token' },
        enabled: true,
        required: true,
        default_tools_approval_mode: 'approve',
        enabled_tools: ['get_screenshot', 'use_figma'],
      },
    });
    assert.equal(config['features.shell_tool'], false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a coding MCP wildcard exposes the full server catalog without inheriting its old tool filter', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-coding-mcp-'));
  try {
    const configPath = join(dir, 'mcp.json');
    writeFileSync(configPath, JSON.stringify({ mcpServers: {
      lucidity: { command: process.execPath, args: ['/fixture/mcp.js'], env: { LUCIDITY_API_KEY: 'test' } },
    } }));
    const inherited = { mcp_servers: {
      lucidity: { command: 'old-server', enabled_tools: ['get_automations'], disabled_tools: ['create_task'] },
      personal: { command: 'other-server' },
    } };
    const mcp = { configPath, allowedTools: ['mcp__lucidity__*'] };
    const config = codexRunConfig({ userPrompt: 'Create a follow-up task', permissionMode: 'auto', mcp }, inherited);
    assert.deepEqual(config.mcp_servers, {
      personal: { command: 'other-server' },
      lucidity: {
        command: process.execPath, args: ['/fixture/mcp.js'], env: { LUCIDITY_API_KEY: 'test' },
        enabled: true, required: true, default_tools_approval_mode: 'approve',
      },
    });
    const noTools = codexRunConfig({ userPrompt: 'Interpret only', noTools: true, mcp }, inherited);
    assert.equal((noTools.mcp_servers as Record<string, { enabled: boolean }>).lucidity!.enabled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('coding retains inherited connector transport, tool policy and disabled entries without null TOML fields', () => {
  const inherited = {
    mcp_servers: {
      'figma.remote': {
        url: 'https://mcp.example.test/mcp', bearer_token_env_var: 'FIGMA_TOKEN',
        http_headers: { 'X-Region': 'test' }, env_http_headers: { Authorization: 'AUTH_HEADER' },
        enabled_tools: ['read', 'edit'], disabled_tools: ['edit'],
        default_tools_approval_mode: 'prompt',
        tools: { read: { approval_mode: 'approve', enabled: true, output_token_limit: null } },
        tool_timeout_sec: null,
      },
      local: { command: 'fixture-server', args: ['--read'], cwd: '/fixture', env: { MODE: 'read' }, enabled: true },
      disabled: { command: 'disabled-server', enabled: false },
    },
    features: { apps: true, plugins: true },
    plugins: { personal: { enabled: true }, disabled: { enabled: false } },
  };
  const original = structuredClone(inherited);
  for (const permissionMode of ['default', 'acceptEdits', 'auto', 'bypassPermissions'] as const) {
    const config = codexRunConfig({ userPrompt: 'Use my connector', permissionMode }, inherited);
    const expected = structuredClone(inherited.mcp_servers);
    const { tool_timeout_sec: _timeout, ...remote } = expected['figma.remote'];
    assert.deepEqual(config.mcp_servers, {
      ...expected,
      'figma.remote': { ...remote, tools: { read: { approval_mode: 'approve', enabled: true } } },
    });
    assert.equal(Object.hasOwn(config, 'features.apps'), false);
    assert.equal(Object.hasOwn(config, 'features.plugins'), false);
    assert.equal(Object.hasOwn(config, 'plugins'), false);
  }
  assert.deepEqual(inherited, original);
});

test('read-only, scoped and tool-free runs do not inherit coding connectors', () => {
  for (const policy of [
    {},
    { permissionMode: 'plan' as const },
    { permissionMode: 'auto' as const, readTools: [] },
    { permissionMode: 'auto' as const, noTools: true },
    { isolateContext: true, noTools: true },
  ]) {
    const config = codexRunConfig({ userPrompt: 'Scoped request', ...policy }, {
      mcp_servers: { personal: { url: 'https://mcp.example.test/mcp', enabled: true } },
      plugins: { personal: { enabled: true } },
    });
    assert.deepEqual(config.mcp_servers, { personal: { url: 'https://mcp.example.test/mcp', enabled: false } });
    assert.equal(config['features.apps'], false);
    assert.equal(config['features.plugins'], false);
    assert.deepEqual(config.plugins, { personal: { enabled: false } });
  }
});

class FakeCodex implements CodexConnection {
  events = new AsyncQueue<RpcMessage>();
  calls: { method: string; params: any }[] = [];
  closed = false;
  onRequest?: (message: RpcMessage) => Promise<unknown>;
  accountType = 'chatgpt';
  workspaceId?: unknown;
  async request<T>(method: string, params: any): Promise<T> {
    this.calls.push({ method, params });
    let result: unknown = {};
    if (method === 'account/read')
      result = { account: { type: this.accountType, workspaceName: 'work' }, workspaceRouting: { chatgptAccountId: this.workspaceId } };
    if (method === 'config/read')
      result = {
        config: {
          mcp_servers: {
            personal: { command: 'private-server', tool_timeout_sec: null },
          },
        },
      };
    if (method === 'thread/start' || method === 'thread/resume')
      result = { thread: { id: 'thread' } };
    if (method === 'turn/start') {
      result = { turn: { id: 'turn' } };
      this.events.push({
        method: 'item/agentMessage/delta',
        params: { threadId: 'thread', turnId: 'turn', delta: 'working' },
      });
    }
    if (method === 'turn/steer') {
      this.events.push({
        method: 'item/completed',
        params: {
          threadId: 'thread',
          turnId: 'turn',
          item: {
            type: 'agentMessage',
            text: 'corrected',
            phase: 'final_answer',
          },
        },
      });
      this.events.push({
        method: 'turn/completed',
        params: {
          threadId: 'thread',
          turn: { id: 'turn', status: 'completed' },
        },
      });
    }
    return result as T;
  }
  respond() {}
  close() {
    this.closed = true;
    this.events.end();
  }
}

test('only a completed Lucidity attachment tool publishes an attachment event', async () => {
  const connection = new FakeCodex();
  const executor = new CodexExecutor({ connect: () => connection });
  const attachment = { id: '0192f3a0-0000-7000-8000-000000000002', name: 'screen.png', mediaType: 'image/png', size: 7, sha256: 'a'.repeat(64), origin: 'generated' as const };
  const events = [];
  for await (const event of executor.runStream({ requestId: 'attachment', userPrompt: 'Show the screenshot' })) {
    events.push(event);
    if (event.type !== 'delta') continue;
    for (const [server, status] of [['other', 'completed'], ['lucidity', 'failed'], ['lucidity', 'completed']] as const) {
      connection.events.push({ method: 'item/completed', params: { threadId: 'thread', turnId: 'turn',
        item: { type: 'mcpToolCall', id: server + status, server, tool: 'attach_file', status,
          result: { structuredContent: { type: 'lucidity.attachment', attachment } } } } });
    }
    await executor.steer('attachment', 'finish');
  }
  assert.deepEqual(events.filter((event) => event.type === 'attachment'), [{ type: 'attachment', attachment }]);
});

test('usage reads account limits without creating a thread or starting inference, and closes on failure', async () => {
  for (const fail of [false, true]) {
    const rpc = new FakeCodex();
    const original = rpc.request.bind(rpc);
    rpc.request = async <T>(method: string, params: unknown): Promise<T> => {
      if (method !== 'account/rateLimits/read') return original(method, params);
      if (fail) throw new Error('unavailable');
      return { rateLimits: { secondary: { usedPercent: 42, windowDurationMins: 10080 } } } as T;
    };
    const executor = new CodexExecutor({ connect: () => rpc });
    if (fail) await assert.rejects(executor.usage(), /unavailable/);
    else assert.equal((await executor.usage()).windows[0]?.usedPercent, 42);
    assert.ok(rpc.closed);
    assert.ok(!rpc.calls.some(c => /^(thread|turn)\//.test(c.method)));
  }
});

test('Codex keeps request ownership until connection teardown finishes', async () => {
  const connection = new FakeCodex();
  let release!: () => void;
  const teardown = new Promise<void>((resolve) => {
    release = resolve;
  });
  let closing!: () => void;
  const closed = new Promise<void>((resolve) => {
    closing = resolve;
  });
  connection.close = async () => {
    closing();
    await teardown;
    connection.events.end();
  };
  const executor = new CodexExecutor({ connect: () => connection });
  let finished = false;
  const run = (async () => {
    for await (const event of executor.runStream({
      requestId: 'owned',
      userPrompt: 'test',
    })) {
      if (event.type === 'delta') await executor.steer('owned', 'finish');
    }
    finished = true;
  })();
  await closed;
  assert.equal(finished, false);
  release();
  await run;
  assert.equal(finished, true);
});

test('Codex resumes the requested thread, steers the expected turn, and uses the final answer', async () => {
  const connection = new FakeCodex();
  const executor = new CodexExecutor({ connect: () => connection });
  const events = [];
  for await (const event of executor.runStream({
    requestId: 'request',
    userPrompt: 'hello',
    resume: 'existing',
    model: 'gpt-6-astra',
  })) {
    events.push(event);
    if (event.type === 'delta') await executor.steer('request', 'correct it', [{ mediaType: 'image/png', dataBase64: 'aGVsbG8=' }]);
  }
  assert.equal(
    connection.calls.find((c) => c.method === 'thread/resume')?.params.threadId,
    'existing',
  );
  assert.equal(
    connection.calls.find((c) => c.method === 'turn/steer')?.params
      .expectedTurnId,
    'turn',
  );
  assert.deepEqual(connection.calls.find(c => c.method === 'turn/steer')?.params.input, [
    { type: 'image', url: 'data:image/png;base64,aGVsbG8=' },
    { type: 'text', text: 'correct it', text_elements: [] },
  ]);
  assert.equal(events.at(-1)?.type, 'done');
  assert.equal((events.at(-1) as { text: string }).text, 'corrected');
  assert.ok(connection.closed);
  await assert.rejects(executor.steer('request', 'late'), /no longer running/);
});

test('Codex holds an early correction until turn startup supplies its target ID', async () => {
  let starting!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { starting = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  class StartingCodex extends FakeCodex {
    async request<T>(method: string, params: any): Promise<T> {
      if (method === 'turn/start') { starting(); await gate; }
      return super.request<T>(method, params);
    }
  }
  const connection = new StartingCodex();
  const executor = new CodexExecutor({ connect: () => connection });
  const running = executor.run({ requestId: 'starting', userPrompt: 'Start work' });
  try {
    await started;
    let settled = false;
    const images = [{ mediaType: 'image/png' as const, dataBase64: 'aGVsbG8=' }];
    const correction = executor.steer('starting', 'Use this instead', images);
    void correction.then(() => { settled = true; }, () => { settled = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false, 'starting is not a rejected or already-delivered correction');
    assert.equal(connection.calls.some(call => call.method === 'turn/steer'), false);
    release();
    await correction;
    assert.equal((await running).text, 'corrected');
    const calls = connection.calls.filter(call => call.method === 'turn/steer');
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.params.expectedTurnId, 'turn');
    assert.deepEqual(calls[0]!.params.input, [
      { type: 'image', url: 'data:image/png;base64,aGVsbG8=' },
      { type: 'text', text: 'Use this instead', text_elements: [] },
    ]);
  } finally { release(); connection.close(); await running.catch(() => {}); await executor.dispose(); }
});

test('API-key authentication fails before creating any thread', async () => {
  const connection = new FakeCodex();
  connection.accountType = 'apiKey';
  const executor = new CodexExecutor({ connect: () => connection });
  await assert.rejects(
    executor.run({ userPrompt: 'hello' }),
    /ChatGPT subscription login/,
  );
  assert.ok(!connection.calls.some((call) => call.method === 'thread/start'));
  assert.ok(connection.closed);
});

test('daemon permission modes select the reviewer and sandbox for new and resumed Codex threads', async (t) => {
  const modes: {
    mode: ExecutorRunInput['permissionMode'];
    reviewer: string;
    policy: string;
    sandbox: string;
  }[] = [
    {
      mode: 'auto',
      reviewer: 'auto_review',
      policy: 'on-request',
      sandbox: 'workspace-write',
    },
    {
      mode: 'default',
      reviewer: 'user',
      policy: 'on-request',
      sandbox: 'workspace-write',
    },
    {
      mode: 'acceptEdits',
      reviewer: 'user',
      policy: 'on-request',
      sandbox: 'workspace-write',
    },
    { mode: 'plan', reviewer: 'user', policy: 'never', sandbox: 'read-only' },
    {
      mode: undefined,
      reviewer: 'user',
      policy: 'never',
      sandbox: 'read-only',
    },
    {
      mode: 'bypassPermissions',
      reviewer: 'user',
      policy: 'never',
      sandbox: 'danger-full-access',
    },
  ];
  for (const resume of [undefined, 'existing']) {
    for (const { mode, reviewer, policy, sandbox } of modes) {
      await t.test(
        `${mode ?? 'off'}: ${resume ? 'resume' : 'start'}`,
        async () => {
          const connection = new FakeCodex();
          const executor = new CodexExecutor({ connect: () => connection });
          for await (const event of executor.runStream({
            requestId: 'permissions',
            userPrompt: 'hello',
            permissionMode: mode,
            resume,
          })) {
            if (event.type === 'delta')
              await executor.steer('permissions', 'finish');
          }
          const params = connection.calls.find(
            (call) =>
              call.method === (resume ? 'thread/resume' : 'thread/start'),
          )!.params;
          assert.equal(params.approvalsReviewer, reviewer);
          assert.equal(params.approvalPolicy, policy);
          assert.equal(params.sandbox, sandbox);
          if (resume) assert.equal(params.threadId, resume);
          assert.ok(connection.closed);
        },
      );
    }
  }
});

test('Auto mode still honors human approval decisions when Codex forwards a request', async (t) => {
  for (const decision of [true, false, undefined]) {
    await t.test(`human decision: ${decision ?? 'no handler'}`, async () => {
      const connection = new FakeCodex();
      const executor = new CodexExecutor({ connect: () => connection });
      const approvals: unknown[] = [];
      for await (const event of executor.runStream({
        requestId: 'approval',
        userPrompt: 'hello',
        permissionMode: 'auto',
        onApproval:
          decision === undefined
            ? undefined
            : async (approval) => {
                approvals.push(approval);
                return decision;
              },
      })) {
        if (event.type !== 'delta') continue;
        for (const method of [
          'item/commandExecution/requestApproval',
          'item/fileChange/requestApproval',
        ]) {
          const result = await connection.onRequest!({
            id: 1,
            method,
            params: { threadId: 'thread', turnId: 'turn' },
          });
          assert.deepEqual(result, {
            decision: decision ? 'accept' : 'decline',
          });
        }
        assert.equal(approvals.length, decision === undefined ? 0 : 2);
        await executor.steer('approval', 'finish');
      }
    });
  }
});

test('companion config disables inherited MCP/plugins and does not round-trip null TOML fields', () => {
  const config = codexRunConfig(
    { userPrompt: 'hello' },
    {
      mcp_servers: {
        'server.with.dot': { command: 'private', tool_timeout_sec: null },
      },
      plugins: { personal: { enabled: true } },
    },
  );
  assert.deepEqual(config.mcp_servers, {
    'server.with.dot': { command: 'private', enabled: false },
  });
  assert.deepEqual(config.plugins, { personal: { enabled: false } });
  assert.equal(config['features.shell_tool'], false);
  assert.equal(config['features.multi_agent'], false);
});

test('planning keeps the filesystem read-only and rejects write approvals', async () => {
  const connection = new FakeCodex();
  const executor = new CodexExecutor({ connect: () => connection });
  for await (const event of executor.runStream({
    requestId: 'plan',
    userPrompt: 'plan',
    permissionMode: 'plan',
    onApproval: async () => {
      throw new Error('must not ask');
    },
  })) {
    if (event.type !== 'delta') continue;
    const start = connection.calls.find(
      (call) => call.method === 'thread/start',
    )!.params;
    assert.equal(start.sandbox, 'read-only');
    assert.equal(start.approvalPolicy, 'never');
    assert.equal(start.config['features.hooks'], false);
    assert.deepEqual(
      await connection.onRequest!({
        id: 1,
        method: 'item/fileChange/requestApproval',
        params: { threadId: 'thread', turnId: 'turn' },
      }),
      { decision: 'decline' },
    );
    await executor.steer('plan', 'finish');
  }
});

test('cancel interrupts the owning turn, closes its process, and rejects late steering', async () => {
  const connection = new FakeCodex();
  const executor = new CodexExecutor({ connect: () => connection });
  const controller = new AbortController();
  await assert.rejects(
    async () => {
      for await (const event of executor.runStream({
        requestId: 'cancel',
        userPrompt: 'hello',
        signal: controller.signal,
      })) {
        if (event.type === 'delta') controller.abort();
      }
    },
    { name: 'AbortError' },
  );
  assert.deepEqual(
    connection.calls.find((call) => call.method === 'turn/interrupt')?.params,
    { threadId: 'thread', turnId: 'turn' },
  );
  assert.ok(connection.closed);
  await assert.rejects(
    executor.steer('cancel', 'too late'),
    /no longer running/,
  );
});

test('MCP discovery uses scoped ephemeral config, paginates and never starts a turn', async () => {
  const connection = new FakeCodex();
  const original = connection.request.bind(connection);
  const cursors: unknown[] = [];
  connection.request = async <T>(method: string, params: any): Promise<T> => {
    if (method !== 'mcpServerStatus/list') return original<T>(method, params);
    assert.equal(params.threadId, 'thread');
    cursors.push(params.cursor);
    return { data: params.cursor
      ? [{ name: 'failed', runtimeStatus: 'failed', toolsError: 'secret diagnostic', tools: {} }]
      : [{ name: 'personal', runtimeStatus: 'connected', tools: { one: {}, two: {} }, config: { secret: 'never forward' } }],
      nextCursor: params.cursor ? null : 'next' } as T;
  };
  const servers = await new CodexExecutor({ connect: () => connection }).mcpStatus({ cwd: '/repo', permissionMode: 'auto' });
  assert.deepEqual(servers, [{ name: 'personal', status: 'connected', toolCount: 2 }, { name: 'failed', status: 'failed' }]);
  assert.deepEqual(cursors, [null, 'next']);
  const start = connection.calls.find(call => call.method === 'thread/start')!.params;
  assert.equal(start.ephemeral, true);
  assert.equal(start.cwd, '/repo');
  assert.notEqual(start.config.mcp_servers.personal.enabled, false);
  assert.equal(connection.calls.some(call => call.method === 'turn/start'), false);
  assert.ok(connection.closed);
});

test('MCP discovery closes the Codex transport on failure', async () => {
  const connection = new FakeCodex();
  const original = connection.request.bind(connection);
  connection.request = async <T>(method: string, params: any): Promise<T> => {
    if (method === 'mcpServerStatus/list') throw new Error('Discovery failed');
    return original<T>(method, params);
  };
  await assert.rejects(new CodexExecutor({ connect: () => connection }).mcpStatus(), /Discovery failed/);
  assert.ok(connection.closed);
});

test('Codex discovery preserves recommendations across all catalog pages without starting a turn', async () => {
  const connection = new FakeCodex();
  const original = connection.request.bind(connection);
  const cursors: unknown[] = [];
  connection.request = async <T>(method: string, params: any): Promise<T> => {
    if (method !== 'model/list') return original<T>(method, params);
    cursors.push(params.cursor);
    return {
      data: [
        {
          model: params.cursor ? 'new-model' : 'old-model',
          displayName: 'Discovered',
          serviceTiers: params.cursor ? [{ id: 'priority', name: 'Fast' }] : [{ id: 'ultrafast', name: 'Ultrafast' }],
          description: 'From provider',
          isDefault: Boolean(params.cursor),
          defaultReasoningEffort: 'low',
          upgrade: params.cursor ? null : 'new-model',
          supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
        },
      ],
      nextCursor: params.cursor ? null : 'page2',
    } as T;
  };
  const models = await new CodexExecutor({
    connect: () => connection,
  }).models();
  assert.deepEqual(cursors, [null, 'page2']);
  assert.equal(models[0]?.supportsFastMode, undefined);
  assert.equal(models[1]?.supportsFastMode, true);
  assert.equal(models[0]?.upgrade, 'new-model');
  assert.equal(models[1]?.isDefault, true);
  assert.equal(models[1]?.defaultEffort, 'low');
  assert.deepEqual(models[1]?.efforts, ['low']);
  assert.ok(!connection.calls.some((call) => call.method === 'turn/start'));
  assert.equal(connection.closed, true);
});

test('automation web access follows selected sources and read-only companion cannot regain a shell', () => {
  const none = codexRunConfig({ userPrompt: 'Report', readTools: [] }, {});
  assert.equal(none.web_search, 'disabled');
  assert.equal(none['features.shell_tool'], false);
  assert.equal(
    codexRunConfig(
      { userPrompt: 'Research', readTools: ['WebSearch', 'WebFetch'] },
      {},
    ).web_search,
    'live',
  );
});

test('native web and image tool activity participates in automation tool-call budgets', async () => {
  const connection = new FakeCodex();
  const executor = new CodexExecutor({ connect: () => connection });
  const calls: string[] = [];
  for await (const event of executor.runStream({
    requestId: 'budget',
    userPrompt: 'Research',
    readTools: ['WebSearch'],
  })) {
    if (event.type === 'delta') {
      for (const type of [
        'webSearch',
        'imageView',
        'imageGeneration',
        'dynamicToolCall',
      ])
        connection.events.push({
          method: 'item/started',
          params: {
            threadId: 'thread',
            turnId: 'turn',
            item: { type, tool: 'custom-read' },
          },
        });
      await executor.steer('budget', 'finish');
    }
    if (event.type === 'tool_call' && event.phase === 'start')
      calls.push(event.name);
  }
  assert.deepEqual(calls, [
    'WebSearch',
    'View image',
    'Generate image',
    'custom-read',
  ]);
});

test('Codex compaction resumes the same thread and waits past the RPC acknowledgement', async () => {
  const connection = new FakeCodex();
  const request = connection.request.bind(connection);
  connection.request = async <T>(method: string, params: any): Promise<T> => {
    const result = await request<T>(method, params);
    if (method === 'thread/compact/start') {
      connection.events.push({
        method: 'turn/started',
        params: { threadId: 'thread', turn: { id: 'compact-turn' } },
      });
      connection.events.push({
        method: 'turn/completed',
        params: {
          threadId: 'other-thread',
          turn: { id: 'compact-turn', status: 'completed' },
        },
      });
    }
    return result;
  };
  const executor = new CodexExecutor({ connect: () => connection });
  const iterator = executor
    .runStream({
      userPrompt: '/compact',
      resume: 'existing',
      requestId: 'compact',
    })
    [Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value.type, 'session');
  assert.equal((await iterator.next()).value.type, 'tool_call');
  let settled = false;
  const next = iterator.next().then((value) => {
    settled = true;
    return value;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'acknowledgement is not completion');
  assert.ok(
    connection.calls.some((call) => call.method === 'thread/compact/start'),
  );
  assert.ok(!connection.calls.some((call) => call.method === 'turn/start'));
  connection.events.push({
    method: 'turn/completed',
    params: {
      threadId: 'thread',
      turn: { id: 'compact-turn', status: 'completed' },
    },
  });
  assert.deepEqual((await next).value, {
    type: 'tool_call',
    name: 'Compact conversation',
    phase: 'end',
  });
  const done = (await iterator.next()).value;
  assert.equal(done.type, 'done');
  assert.equal(done.sessionId, 'thread');
  assert.match(done.text, /compacted/);
  await iterator.return?.();
  assert.ok(connection.closed);
});

test('Codex rejects unsupported or fresh commands before starting an ordinary model turn', async () => {
  const connection = new FakeCodex();
  const executor = new CodexExecutor({ connect: () => connection });
  await assert.rejects(
    executor.run({ userPrompt: '/theme', resume: 'thread' }),
    /not supported/,
  );
  await assert.rejects(
    executor.run({ userPrompt: '/compact' }),
    /Start a conversation/,
  );
  await assert.rejects(
    executor.run({ userPrompt: '/compact keep tests', resume: 'thread' }),
    /does not accept/,
  );
  assert.equal(connection.calls.length, 0);
});

test('failed Codex compaction reports the provider error without a successful done event', async () => {
  const connection = new FakeCodex();
  const request = connection.request.bind(connection);
  connection.request = async <T>(method: string, params: any): Promise<T> => {
    const result = await request<T>(method, params);
    if (method === 'thread/compact/start') {
      connection.events.push({
        method: 'turn/started',
        params: { threadId: 'thread', turn: { id: 'compact-turn' } },
      });
      connection.events.push({
        method: 'turn/completed',
        params: {
          threadId: 'thread',
          turn: {
            id: 'compact-turn',
            status: 'failed',
            error: { message: 'Compaction failed' },
          },
        },
      });
    }
    return result;
  };
  const executor = new CodexExecutor({ connect: () => connection });
  await assert.rejects(
    executor.run({ userPrompt: '/compact', resume: 'thread' }),
    /Compaction failed/,
  );
  assert.ok(connection.closed);
});

test('Codex catalog exposes only implemented controls and limits workspace commands to coding', async () => {
  const executor = new CodexExecutor();
  assert.deepEqual(
    (await executor.commands()).map((c) => c.name),
    ['compact', 'new', 'status', 'rename'],
  );
  assert.deepEqual(
    (await executor.commands({ cwd: '/repo', permissionMode: 'auto' })).map(
      (c) => c.name,
    ),
    ['compact', 'new', 'status', 'rename', 'review', 'skills'],
  );
  assert.equal(
    (await executor.commands()).find((c) => c.name === 'new')?.clearsContext,
    true,
  );
});

test('Codex clear creates fresh context without resuming or prompting the old thread', async () => {
  const connection = new FakeCodex();
  const executor = new CodexExecutor({ connect: () => connection });
  const done = await executor.run({
    userPrompt: '/CLEAR',
    resume: 'old',
    cwd: '/repo',
  });
  assert.match(done.sessionId!, /^lucidity-codex-empty:/);
  assert.match(done.text, /Context cleared/);
  assert.equal(connection.calls.length, 0);
  assert.ok(
    !connection.calls.some((c) =>
      ['thread/resume', 'turn/start'].includes(c.method),
    ),
  );
});

test('Codex rename preserves arguments and status renders limits without account identifiers', async () => {
  const connection = new FakeCodex();
  const request = connection.request.bind(connection);
  connection.request = async <T>(method: string, params: any): Promise<T> => {
    const result = await request<T>(method, params);
    if (method === 'account/rateLimits/read')
      return {
        accountId: 'private-account',
        rateLimitsByLimitId: {
          codex: {
            limitName: 'Codex',
            primary: {
              usedPercent: 25,
              windowDurationMins: 300,
              resetsAt: null,
            },
          },
        },
      } as T;
    return result;
  };
  let executor = new CodexExecutor({ connect: () => connection });
  await executor.run({ userPrompt: '/rename Vacation Plans', resume: 's' });
  assert.deepEqual(
    connection.calls.find((c) => c.method === 'thread/name/set')?.params,
    { threadId: 'thread', name: 'Vacation Plans' },
  );
  executor = new CodexExecutor({ connect: () => connection });
  const done = await executor.run({
    userPrompt: '/status',
    resume: 's',
    model: 'gpt-6-astra',
    effort: 'high',
    cwd: '/repo',
  });
  assert.match(done.text, /gpt-6-astra/);
  assert.match(done.text, /25% used/);
  assert.match(done.text, /high/);
  assert.match(done.text, /repo/);
  assert.doesNotMatch(done.text, /private-account/);
  assert.ok(!connection.calls.some((c) => c.method === 'turn/start'));
});

test('Codex review streams review output and waits for its matching turn to complete', async () => {
  for (const args of ['', 'focus on authentication']) {
    const connection = new FakeCodex();
    const request = connection.request.bind(connection);
    connection.request = async <T>(method: string, params: any): Promise<T> => {
      const result = await request<T>(method, params);
      if (method !== 'review/start') return result;
      assert.deepEqual(
        params.target,
        args
          ? { type: 'custom', instructions: args }
          : { type: 'uncommittedChanges' },
      );
      assert.equal(params.delivery, 'inline');
      connection.events.push({
        method: 'turn/completed',
        params: {
          threadId: 'thread',
          turn: { id: 'other', status: 'completed' },
        },
      });
      connection.events.push({
        method: 'item/completed',
        params: {
          threadId: 'thread',
          turnId: 'review-turn',
          item: { type: 'exitedReviewMode', review: 'Found one issue.' },
        },
      });
      connection.events.push({
        method: 'turn/completed',
        params: {
          threadId: 'thread',
          turn: { id: 'review-turn', status: 'completed' },
        },
      });
      return { turn: { id: 'review-turn' } } as T;
    };
    const executor = new CodexExecutor({ connect: () => connection });
    const done = await executor.run({
      userPrompt: `/review ${args}`,
      resume: 's',
      cwd: '/repo',
      permissionMode: 'auto',
    });
    assert.equal(done.text, 'Found one issue.');
    assert.ok(
      !connection.calls.some((c) =>
        ['turn/start', 'thread/compact/start'].includes(c.method),
      ),
    );
  }
});

test('Codex skills reports enabled skills and loader errors without invoking a skill', async () => {
  const connection = new FakeCodex();
  const request = connection.request.bind(connection);
  connection.request = async <T>(method: string, params: any): Promise<T> => {
    const result = await request<T>(method, params);
    if (method !== 'skills/list') return result;
    assert.deepEqual(params.cwds, ['/repo']);
    return {
      data: [
        {
          skills: [
            { name: 'verify', description: 'Verify code', enabled: true },
            { name: 'hidden', description: 'Disabled', enabled: false },
          ],
          errors: [{ message: 'Malformed frontmatter' }],
        },
      ],
    } as T;
  };
  const executor = new CodexExecutor({ connect: () => connection });
  const done = await executor.run({
    userPrompt: '/skills',
    resume: 's',
    cwd: '/repo',
    permissionMode: 'auto',
  });
  assert.match(done.text, /\$verify/);
  assert.match(done.text, /Malformed frontmatter/);
  assert.doesNotMatch(done.text, /hidden/);
  assert.ok(!connection.calls.some((c) => c.method === 'turn/start'));
});

test('Codex reset markers survive status checks and start a new thread on the next prompt', async () => {
  const connection = new FakeCodex();
  const request = connection.request.bind(connection);
  connection.request = async <T>(method: string, params: any): Promise<T> => {
    const result = await request<T>(method, params);
    if (method === 'account/rateLimits/read')
      return { rateLimitsByLimitId: null, rateLimits: {} } as T;
    if (method === 'turn/start')
      connection.events.push({
        method: 'turn/completed',
        params: {
          threadId: 'thread',
          turn: { id: 'turn', status: 'completed' },
        },
      });
    return result;
  };
  const executor = new CodexExecutor({ connect: () => connection });
  const reset = await executor.run({ userPrompt: '/new', resume: 'old' });
  const status = await executor.run({
    userPrompt: '/status',
    resume: reset.sessionId,
  });
  assert.equal(status.sessionId, reset.sessionId);
  const compact = await executor.run({
    userPrompt: '/compact',
    resume: reset.sessionId,
  });
  assert.match(compact.text, /Not enough/);
  await assert.rejects(
    executor.run({ userPrompt: '/rename Name', resume: reset.sessionId }),
    /Send a message/,
  );
  // A real next process gets a fresh event queue, just as the adapter's default transport does.
  connection.events = new AsyncQueue<RpcMessage>();
  const done = await executor.run({
    userPrompt: 'Hello',
    resume: reset.sessionId,
  });
  assert.equal(done.sessionId, 'thread');
  assert.ok(!connection.calls.some((c) => c.method === 'thread/resume'));
  assert.equal(
    connection.calls.filter((c) => c.method === 'thread/start').length,
    2,
  );
});

test('a cancelled Codex clear cannot replace the current session', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    new CodexExecutor().run({
      userPrompt: '/new',
      resume: 'old',
      signal: controller.signal,
    }),
    { name: 'AbortError' },
  );
});

test('structured interpretation sends a per-turn schema with reasoning effort', async () => {
  const connection = new FakeCodex();
  const schema = {
    type: 'object',
    properties: { title: { type: 'string' } },
    required: ['title'],
    additionalProperties: false,
  };
  const executor = new CodexExecutor({ connect: () => connection });
  const stream = executor.runStream({
    requestId: 'schema-test',
    userPrompt: 'Plan my day',
    noTools: true,
    outputSchema: schema,
    effort: 'high',
  });
  for await (const event of stream) {
    if (event.type === 'delta') {
      assert.deepEqual(
        connection.calls.find((call) => call.method === 'turn/start')?.params
          .outputSchema,
        schema,
      );
      assert.equal(
        connection.calls.find((call) => call.method === 'turn/start')?.params
          .effort,
        'high',
      );
      break;
    }
  }
  assert.ok(connection.closed);
});

class RetainedCodex extends FakeCodex {
  setIdle(idle: boolean) {
    if (idle) this.events.discardPending();
  }
  async request<T>(method: string, params: any): Promise<T> {
    const result = await super.request<T>(method, params);
    if (method === 'turn/start') {
      this.events.push({
        method: 'item/completed',
        params: {
          threadId: 'thread',
          turnId: 'turn',
          item: {
            type: 'agentMessage',
            phase: 'final_answer',
            text: 'complete',
          },
        },
      });
      this.events.push({
        method: 'turn/completed',
        params: {
          threadId: 'thread',
          turn: { id: 'turn', status: 'completed' },
        },
      });
    }
    return result;
  }
}
test('Codex keeps a completed native thread on one initialized connection across turns', async () => {
  const connections: RetainedCodex[] = [];
  const lifecycle: import('./sessionRetention.js').SessionEvent[] = [];
  const executor = new CodexExecutor({
    onSessionEvent: (event) => lifecycle.push(event),
    connect: () => {
      const rpc = new RetainedCodex();
      connections.push(rpc);
      return rpc;
    },
  });
  try {
    const first = await executor.run({
      userPrompt: 'first',
      cwd: '/fixture',
      permissionMode: 'plan',
    });
    const next = await executor.run({
      userPrompt: 'next',
      cwd: '/fixture',
      permissionMode: 'plan',
      resume: first.sessionId,
    });
    assert.equal(next.text, 'complete');
    assert.equal(connections.length, 1);
    const methods = connections[0]!.calls.map((call) => call.method);
    assert.equal(methods.filter((method) => method === 'initialize').length, 1);
    assert.equal(
      methods.filter((method) => method === 'thread/start').length,
      1,
    );
    assert.equal(
      methods.filter((method) => method === 'thread/resume').length,
      0,
    );
    assert.equal(methods.filter((method) => method === 'turn/start').length, 2);
    assert.equal(connections[0]!.closed, false);
    assert.deepEqual(lifecycle.filter((e) => e.durationMs !== undefined).map((e) => e.action), ['started', 'reused']);
  } finally {
    await executor.dispose();
  }
  assert.equal(connections[0]!.closed, true);
});
test('Codex disposes retained permissions before resuming with a different tool scope', async () => {
  const connections: RetainedCodex[] = [];
  const executor = new CodexExecutor({
    connect: () => {
      if (connections.length) assert.equal(connections.at(-1)!.closed, true);
      const rpc = new RetainedCodex();
      connections.push(rpc);
      return rpc;
    },
  });
  try {
    const first = await executor.run({
      userPrompt: 'write',
      cwd: '/fixture',
      permissionMode: 'auto',
    });
    await executor.run({
      userPrompt: 'read',
      cwd: '/fixture',
      permissionMode: 'plan',
      resume: first.sessionId,
    });
    assert.equal(connections.length, 2);
    const resumed = connections[1]!.calls.find(
      (call) => call.method === 'thread/resume',
    );
    assert.equal(resumed?.params.threadId, 'thread');
    assert.equal(resumed?.params.sandbox, 'read-only');
  } finally {
    await executor.dispose();
  }
});
test('cancelling a retained Codex conversation closes it before the next resume', async () => {
  const connections: RetainedCodex[] = [];
  const executor = new CodexExecutor({
    connect: () => {
      const rpc = new RetainedCodex();
      connections.push(rpc);
      return rpc;
    },
  });
  try {
    const first = await executor.run({ userPrompt: 'first' });
    const abort = new AbortController();
    await assert.rejects(
      async () => {
        for await (const event of executor.runStream({
          userPrompt: 'cancel',
          resume: first.sessionId,
          signal: abort.signal,
        }))
          if (event.type === 'delta') abort.abort();
      },
      { name: 'AbortError' },
    );
    assert.equal(connections[0]!.closed, true);
    await executor.run({ userPrompt: 'resume', resume: first.sessionId });
    assert.equal(connections.length, 2);
  } finally {
    await executor.dispose();
  }
});

test('history inspection matches the exact completed turn without resuming or running inference', async () => {
  for (const variant of ['complete', 'wrong-turn', 'partial', 'active', 'corrupt', 'unavailable']) {
    const rpc = new FakeCodex();
    const original = rpc.request.bind(rpc);
    rpc.request = async <T>(method: string, params: unknown): Promise<T> => {
      if (method !== 'thread/read') return original(method, params);
      rpc.calls.push({ method, params });
      if (variant === 'unavailable') throw new Error('missing');
      if (variant === 'corrupt') return {} as T;
      return { thread: { id: 'thread', status: { type: variant === 'active' ? 'active' : 'notLoaded' }, turns: [{
        id: variant === 'wrong-turn' ? 'different' : 'turn', status: variant === 'partial' ? 'inProgress' : 'completed', itemsView: 'full',
        items: [{ type: 'agentMessage', id: 'answer', text: 'Recovered answer', phase: 'final_answer' }],
      }] } } as T;
    };
    const executor = new CodexExecutor({ connect: () => rpc });
    const result = await executor.inspect({ sessionId: 'thread', turnId: 'turn' });
    assert.equal(result.status, variant === 'complete' ? 'completed' : 'unknown', variant);
    assert.deepEqual(rpc.calls.map((call) => call.method), ['initialize', 'account/read', 'thread/read']);
    assert.equal(rpc.closed, true);
  }
});

test('history inspection is bounded and unsupported identities never start a transport', async () => {
  const rpc = new FakeCodex();
  let connects = 0;
  rpc.request = () => new Promise(() => {});
  const executor = new CodexExecutor({ connect: () => { connects++; return rpc; } });
  assert.equal((await executor.inspect({ sessionId: 'thread' })).status, 'unsupported');
  assert.equal(connects, 0);
  assert.equal((await executor.inspect({ sessionId: 'thread', turnId: 'turn' }, { timeoutMs: 5 })).status, 'unknown');
  assert.equal(rpc.closed, true);
});
test('shared answers exclude private instructions, memory, skills and sessions', async () => {
  class SharedCodex extends FakeCodex {
    override async request<T>(method: string, params: any): Promise<T> {
      if (method === 'skills/list') return { data: [{ cwd: '/tmp/context', skills: [{ path: '/private/skill/SKILL.md' }], errors: [] }] } as T;
      return super.request(method, params);
    }
  }
  const connection = new SharedCodex();
  const executor = new CodexExecutor({ connect: () => connection });
  for await (const event of executor.runStream({ requestId: 'shared-test', userPrompt: 'Shared question', systemPrompt: 'Only this thread', cwd: '/tmp/context', noTools: true, isolateContext: true })) {
    if (event.type !== 'delta') continue;
    const params = connection.calls.find((call) => call.method === 'thread/start')!.params;
    assert.equal(params.ephemeral, true);
    assert.equal(params.developerInstructions, 'Only this thread');
    assert.equal(params.config.project_doc_max_bytes, 0);
    assert.equal(params.config['memories.use_memories'], false);
    assert.equal(params.config['tools.view_image'], false);
    assert.deepEqual(params.config['skills.config'], [{ path: '/private/skill', enabled: false }]);
    await executor.steer!('shared-test', 'Finish');
  }
  assert.throws(() => codexRunConfig({ userPrompt: 'x', noTools: true, isolateContext: true, resume: 'private' }, {}));
  assert.equal(connection.closed, true);
});

test('isolated shared requests retain the complete explicit MCP catalog without inherited access', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-shared-mcp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configPath = join(dir, 'mcp.json');
  writeFileSync(configPath, JSON.stringify({ mcpServers: {
    lucidity: { command: process.execPath, args: ['/fixture/mcp.js'] },
  } }));
  const input = { userPrompt: 'Delete the specified task', isolateContext: true,
    mcp: { configPath, allowedTools: ['mcp__lucidity__*'] } };
  const config = codexRunConfig(input, { mcp_servers: {
    personal: { command: 'private-server' }, lucidity: { command: 'old', disabled_tools: ['delete_task'] },
  } });
  assert.deepEqual(config.mcp_servers, {
    personal: { command: 'private-server', enabled: false },
    lucidity: { command: process.execPath, args: ['/fixture/mcp.js'], enabled: true,
      required: true, default_tools_approval_mode: 'approve' },
  });
  assert.equal(config.web_search, 'disabled');
  assert.equal(config['features.shell_tool'], false);
  assert.equal(config['features.apply_patch_freeform'], false);
  assert.equal(config['memories.use_memories'], false);
  assert.equal(config.project_doc_max_bytes, 0);
  assert.throws(() => codexRunConfig({ ...input, resume: 'private' }, {}));
  assert.throws(() => codexRunConfig({ ...input, permissionMode: 'auto' }, {}));
  assert.throws(() => codexRunConfig({ ...input, readTools: ['Read'] }, {}));
  assert.throws(() => codexRunConfig({ ...input, allowedTools: ['Bash'] }, {}));
});

 test('Codex reopens when environment changes and supports disabling retention', async () => {
  for (const disabled of [false, true]) {
    const connections: RetainedCodex[] = [];
    const executor = new CodexExecutor({
      sessionRetention: { maxIdleSessions: disabled ? 0 : 2 },
      connect: () => { const rpc = new RetainedCodex(); connections.push(rpc); return rpc; },
    });
    try {
      const first = await executor.run({ userPrompt: 'first', env: { LUCIDITY_PORT: '4100' } });
      assert.equal(connections[0]!.closed, disabled);
      await executor.run({ userPrompt: 'next', resume: first.sessionId,
        env: { LUCIDITY_PORT: disabled ? '4100' : '4110' } });
      assert.equal(connections.length, 2);
      assert.equal(connections[0]!.closed, true);
      assert.ok(connections[1]!.calls.some((c) => c.method === 'thread/resume'));
    } finally { await executor.dispose(); }
  }
});

test('automatic compaction reports its lifecycle only for the current Codex turn', async () => {
  const connection = new FakeCodex();
  const executor = new CodexExecutor({ connect: () => connection });
  const events = [];
  let sent = false;
  for await (const event of executor.runStream({ requestId: 'compaction-status', userPrompt: 'Continue' })) {
    events.push(event);
    if (event.type !== 'delta' || sent) continue;
    sent = true;
    for (const turnId of ['other', 'turn']) for (const method of ['item/started', 'item/completed'])
      connection.events.push({ method, params: { threadId: 'thread', turnId, item: { type: 'contextCompaction', id: 'compact' } } });
    await executor.steer('compaction-status', 'finish');
  }
  assert.deepEqual(events.filter(e => e.type === 'compaction'), [
    { type: 'compaction', phase: 'start' }, { type: 'compaction', phase: 'end' },
  ]);
});

test('Codex receipts confirm thread metadata without treating turn effort overrides as observed', async () => {
  for (const effort of [undefined, 'high']) {
    const connection = new FakeCodex();
    const original = connection.request.bind(connection);
    connection.request = async <T>(method: string, params: any): Promise<T> => {
      const result = await original<T>(method, params);
      if (method === 'thread/start') return { thread: { id: 'thread' }, model: 'reported-model', reasoningEffort: 'low' } as T;
      if (method === 'turn/start') {
        connection.events.push({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } } });
      }
      return result;
    };
    const reports: any[] = [];
    const executor = new CodexExecutor({ connect: () => connection });
    for await (const _ of executor.runStream({ userPrompt: 'Do it', model: 'alias', effort, onExecutionSettings: r => reports.push(r) })) {}
    assert.equal(reports[0].settings.model, 'reported-model');
    assert.equal(reports[0].settings.effort, effort ? null : 'low');
    assert.equal(reports[0].settings.provenance.effort, effort ? 'turn-override-not-echoed' : 'provider-response');
    await executor.dispose();
  }
});

test('retained Codex connections do not promote an earlier thread snapshot to current confirmation', async () => {
  const connection = new RetainedCodex();
  const original = connection.request.bind(connection);
  connection.request = async <T>(method: string, params: any): Promise<T> => {
    const result = await original<T>(method, params);
    return method === 'thread/start'
      ? { thread: { id: 'thread' }, model: 'previously-reported-model', reasoningEffort: 'low' } as T : result;
  };
  const executor = new CodexExecutor({ connect: () => connection });
  const reports: any[] = [];
  try {
    const first = await executor.run({ userPrompt: 'first', onExecutionSettings: r => reports.push(r) });
    await executor.run({ userPrompt: 'next', resume: first.sessionId, onExecutionSettings: r => reports.push(r) });
    assert.equal(reports[0].settings.model, 'previously-reported-model');
    assert.equal(reports[1].settings.model, null);
    assert.equal(reports[1].settings.effort, null);
    assert.equal(reports[1].evidence, 'retained-connection-no-new-settings-response');
  } finally { await executor.dispose(); }
});

function assertCodexIdentity(id: string | undefined) {
  if (id !== 'work') throw new Error('Wrong workspace');
}

test('guarded Codex retries a transient workspace lookup once on the same connection before sending work', async t => {
  const rpc = new RetainedCodex();
  rpc.workspaceId = 'work';
  let reads = 0, connections = 0;
  const request = rpc.request.bind(rpc);
  rpc.request = async <T>(method: string, params: unknown) => {
    const result = await request<T>(method, params);
    if (method === 'account/read' && ++reads === 1)
      throw new CodexRpcError('Workspace routing discovery timed out.', method, 'rejected');
    return result;
  };
  const executor = new CodexExecutor({ connect: () => { connections++; return rpc; } });
  t.after(() => executor.dispose());
  await executor.run({ userPrompt: 'start', assertCodexIdentity });
  assert.equal(connections, 1);
  assert.deepEqual(rpc.calls.slice(0, 4).map(c => c.method), ['initialize', 'account/read', 'account/read', 'config/read']);
  assert.equal(rpc.calls.filter(c => c.method === 'turn/start').length, 1);
});

test('guarded Codex separates verification failures and denies work before thread start', async t => {
  for (const [scenario, fault, expected, attempts] of [
    ['persistent routing rejection', new CodexRpcError('Workspace routing discovery timed out.', 'account/read', 'rejected'), /Could not read the Codex account/, 2],
    ['other rejection', new CodexRpcError('private provider details', 'account/read', 'rejected'), /Could not read the Codex account/, 1],
    ['disconnected', new CodexRpcError('private provider details', 'account/read', 'disconnected'), /Could not read the Codex account/, 1],
    ['request timeout', new CodexRpcError('private provider details', 'account/read', 'timeout'), /Could not read the Codex account/, 1],
    ['malformed response', {}, /Could not read the Codex account/, 1],
    ['unknown account type', { account: { type: 'unexpected' } }, /Could not read the Codex account/, 1],
    ['login required', { account: null }, /needs ChatGPT subscription login/, 1],
    ['missing identity', { account: { type: 'chatgpt' } }, /usable workspace/, 1],
    ['unusable identity', { account: { type: 'chatgpt' }, workspaceRouting: { chatgptAccountId: '  ' } }, /usable workspace/, 1],
    ['workspace mismatch', { account: { type: 'chatgpt' }, workspaceRouting: { chatgptAccountId: 'private-workspace' } }, /different workspace/, 1],
  ] as const) {
    await t.test(scenario, async sub => {
      const rpc = new RetainedCodex();
      const request = rpc.request.bind(rpc);
      rpc.request = async <T>(method: string, params: unknown) => {
        const result = await request<T>(method, params);
        if (method !== 'account/read') return result;
        if (fault instanceof Error) throw fault;
        return fault as T;
      };
      const executor = new CodexExecutor({ connect: () => rpc });
      sub.after(() => executor.dispose());
      await assert.rejects(executor.run({ userPrompt: 'start', assertCodexIdentity(id) {
        throw Error(id === undefined ? 'Missing usable workspace' : 'Signed into a different workspace');
      } }), error => {
        assert.ok(error instanceof Error);
        assert.match(error.message, expected);
        assert.doesNotMatch(error.message, /private/);
        if (fault instanceof CodexRpcError) {
          assert.ok(error instanceof CodexAccountLookupError);
          assert.equal(error.transient, scenario !== 'other rejection');
        }
        return true;
      });
      assert.deepEqual(rpc.calls.map(c => c.method), ['initialize', ...Array(attempts).fill('account/read')]);
    });
  }
});

test('cancelling a guarded Codex account read never retries or starts work', async t => {
  const rpc = new FakeCodex();
  const controller = new AbortController();
  const request = rpc.request.bind(rpc);
  rpc.request = async <T>(method: string, params: unknown) => {
    const result = await request<T>(method, params);
    if (method === 'account/read') {
      controller.abort();
      throw new CodexRpcError('Workspace routing discovery timed out.', method, 'rejected');
    }
    return result;
  };
  const executor = new CodexExecutor({ connect: () => rpc });
  t.after(() => executor.dispose());
  await assert.rejects(executor.run({ userPrompt: 'start', assertCodexIdentity, signal: controller.signal }), { name: 'AbortError' });
  assert.deepEqual(rpc.calls.map(c => c.method), ['initialize', 'account/read']);
});

test('guarded Codex execution opts into workspace routing once and rechecks the pooled connection', async t => {
  const rpc = new RetainedCodex();
  rpc.workspaceId = 'work';
  const executor = new CodexExecutor({ connect: () => rpc });
  t.after(() => executor.dispose());
  const input = { userPrompt: 'start', assertCodexIdentity };
  const { sessionId: resume } = await executor.run(input);
  await executor.run({ ...input, resume });
  const calls = rpc.calls;
  assert.deepEqual(calls.filter(c => c.method === 'initialize').map(c => c.params.capabilities), [{ experimentalApi: true }]);
  assert.equal(calls.filter(c => c.method === 'turn/start').length, 2);
  for (const [i, call] of calls.entries()) {
    if (call.method === 'turn/start' || call.method === 'thread/start')
      assert.deepEqual(calls[i - 1], { method: 'account/read', params: { refreshToken: false } });
  }
  rpc.workspaceId = 'personal';
  await assert.rejects(executor.run({ ...input, resume }), /Wrong workspace/);
  assert.equal(calls.filter(c => c.method === 'turn/start').length, 2);
  assert.equal(rpc.closed, true);
});

test('a replacement transport must prove its own identity before resume', async t => {
  const first = new RetainedCodex(), replacement = new RetainedCodex();
  first.workspaceId = 'work';
  const executor = new CodexExecutor({ connect: () => first.closed ? replacement : first });
  t.after(() => executor.dispose());
  const input = { userPrompt: 'start', assertCodexIdentity };
  const { sessionId: resume } = await executor.run(input);
  await assert.rejects(executor.run({ ...input, resume, model: 'changed' }), /Wrong workspace/);
  assert.deepEqual(replacement.calls.map(c => c.method), ['initialize', 'account/read']);
  assert.equal(replacement.calls[0]?.params.capabilities.experimentalApi, true);
});

test('a changed workspace after session publication blocks prompts and commands', async () => {
  for (const userPrompt of ['continue', '/compact', '/review', '/rename new']) {
    const rpc = new RetainedCodex();
    rpc.workspaceId = 'work';
    const executor = new CodexExecutor({ connect: () => rpc });
    await assert.rejects(async () => {
      for await (const event of executor.runStream({ userPrompt, resume: 'thread', cwd: '/fixture', permissionMode: 'auto', assertCodexIdentity })) {
        if (event.type === 'session') rpc.workspaceId = 'personal';
      }
    }, /Wrong workspace/);
    assert.equal(rpc.calls.some(c => ['turn/start', 'thread/compact/start', 'review/start', 'thread/name/set'].includes(c.method)), false);
  }
});

test('a workspace display name cannot authorize inspection, MCP startup or a live steer', async () => {
  const rpc = new FakeCodex();
  rpc.workspaceId = 'work';
  const executor = new CodexExecutor({ connect: () => rpc });
  for await (const event of executor.runStream({ userPrompt: 'go', requestId: 'live', assertCodexIdentity })) {
    if (event.type !== 'delta') continue;
    rpc.workspaceId = undefined;
    await assert.rejects(executor.steer('live', 'secret'), /Wrong workspace/);
    break;
  }
  assert.equal(rpc.calls.some(c => c.method === 'turn/steer'), false);
  const missing = new FakeCodex();
  const recovery = new CodexExecutor({ connect: () => missing });
  assert.equal((await recovery.inspect({ sessionId: 's', turnId: 't' }, { assertCodexIdentity })).status, 'unknown');
  await assert.rejects(recovery.mcpStatus({ assertCodexIdentity }), /Wrong workspace/);
  assert.deepEqual(missing.calls.map(c => c.method), ['initialize', 'account/read', 'initialize', 'account/read']);
});

test('Codex validates Fast on the retained connection and sets only the requested turn tier', async () => {
  let tier = 'priority';
  class TieredCodex extends RetainedCodex {
    override async request<T>(method: string, params: any): Promise<T> {
      if (method === 'model/list')
        return { data: [{ model: 'fixture', serviceTiers: [{ id: tier }] }], nextCursor: null } as T;
      return super.request<T>(method, params);
    }
  }
  const rpc = new TieredCodex();
  const executor = new CodexExecutor({ connect: () => rpc });
  const input = { model: 'fixture', userPrompt: 'work', cwd: '/fixture' };
  const fastMode = { provider: 'codex', model: 'fixture' } as const;
  try {
    const { sessionId: resume } = await executor.run(input);
    await executor.run({ ...input, resume, fastMode });
    await executor.run({ ...input, resume });
    tier = 'ultrafast';
    await assert.rejects(executor.run({ ...input, resume, fastMode }), /Fast mode/);
    await assert.rejects(executor.run({ ...input, resume, fastMode, model: 'other' }), /Fast mode/);
    await assert.rejects(executor.run({ ...input, resume, fastMode, userPrompt: '/review' }), /Fast mode/);
    const starts = rpc.calls.filter(call => call.method === 'turn/start');
    assert.deepEqual(starts.map(call => call.params.serviceTierForTurn), [undefined, 'priority', undefined]);
    assert.equal(rpc.calls.filter(call => call.method === 'initialize').length, 1);
    assert.ok(rpc.calls.every(call => !call.params || !('serviceTier' in call.params)));
  } finally { await executor.dispose(); }
});
