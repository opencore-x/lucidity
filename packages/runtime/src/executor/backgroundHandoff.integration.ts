/** The real SDK and its bundled CLI in an isolated home, with a scripted model on loopback.
 * Proves a background shell command and a background subagent survive a released turn and
 * report back in the next one. No account, network or real data is used.
 *
 *   node --import tsx --test src/executor/backgroundHandoff.integration.ts */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeAgentExecutor } from './claudeAgent.js';
import type { BackgroundRelease, ExecutorRunInput } from './types.js';

type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown };
type Message = { role: string; content: string | { type: string; text?: string }[] };
const textOf = (m: Message) => typeof m.content === 'string' ? m.content : m.content.map((b) => b.text ?? '').join('\n');

async function scriptedModel() {
  let n = 0;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (!req.url!.startsWith('/v1/messages') || req.url!.includes('count_tokens'))
      return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}');
    const body = JSON.parse(raw) as { model: string; stream?: boolean; messages: Message[] };
    const users = body.messages.filter((m) => m.role === 'user');
    const last = users.at(-1)!, said = textOf(last);
    const sub = textOf(users[0]!).includes('SUBAGENT-PROMPT');
    const text = (value: string): Block => ({ type: 'text', text: value });
    const tool = (name: string, input: unknown): Block => ({ type: 'tool_use', id: `toolu_${++n}`, name, input });
    const block = Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_result')
      ? text(sub ? 'SUBAGENT-REPORT-42' : 'started')
      : said.includes('<task-notification>') ? text(`Reported ${said.match(/(SHELL|SUBAGENT)-REPORT-42/)?.[0]}`)
      : sub ? tool('Bash', { command: 'sleep 6' })
      : said.includes('START-SHELL') ? tool('Bash', { command: 'sleep 8 && echo SHELL-REPORT-42', run_in_background: true })
      : said.includes('START-AGENT') ? tool('Agent', { description: 'report job', prompt: 'SUBAGENT-PROMPT wait then report',
        subagent_type: 'general-purpose', run_in_background: true })
      : text(said.includes('WHAT-IS-2+2') ? 'Four' : 'ok');
    const stop = block.type === 'tool_use' ? 'tool_use' : 'end_turn';
    const message = { id: `msg_${++n}`, type: 'message', role: 'assistant', model: body.model, content: [] as Block[],
      stop_reason: null as string | null, stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } };
    if (!body.stream)
      return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content: [block], stop_reason: stop }));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send('message_start', { message });
    send('content_block_start', { index: 0, content_block: block.type === 'text' ? text('') : { ...block, input: {} } });
    send('content_block_delta', { index: 0, delta: block.type === 'text'
      ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
    send('message_stop', {});
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => { server.closeAllConnections(); server.close(); } };
}

for (const job of ['SHELL', 'AGENT'] as const) {
  test(`a background ${job.toLowerCase()} job survives the released turn and reports in the next`, { timeout: 90_000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'lucidity-handoff-'));
    await mkdir(join(root, 'work'));
    const model = await scriptedModel();
    let processes = 0;
    const executor = new ClaudeAgentExecutor({ query: ((params) => {
      processes++;
      const active = query({ ...params, options: { ...params.options, model: 'claude-haiku-5-5', env: {
        PATH: process.env.PATH, HOME: root, CLAUDE_CONFIG_DIR: join(root, '.claude'),
        ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'sk-ant-scripted', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } } });
      active.accountInfo = async () => ({ apiProvider: 'firstParty', tokenSource: 'oauth', subscriptionType: 'Claude Max' });
      return active;
    }) as typeof query });
    try {
      let release: BackgroundRelease | undefined;
      const turn = async (input: Partial<ExecutorRunInput> & { userPrompt: string }, onWait?: () => void) => {
        for await (const event of executor.runStream({ cwd: join(root, 'work'), permissionMode: 'default', timeoutMs: null,
          onApproval: async () => true, onBackgroundWait: (next) => { release = next; if (next) onWait?.(); }, ...input }))
          if (event.type === 'done') return event;
        throw new Error('no result');
      };
      const first = await turn({ requestId: 'first', userPrompt: `START-${job}` }, () => setImmediate(() => release?.()));
      assert.equal(first.text, 'started');
      let waited = false;
      const second = await turn({ requestId: 'second', userPrompt: 'WHAT-IS-2+2', resume: first.sessionId }, () => { waited = true; });
      assert.equal(second.text, `Four\n\nReported ${job === 'SHELL' ? 'SHELL' : 'SUBAGENT'}-REPORT-42`);
      assert(waited, 'the next turn should wait for the inherited job');
      assert.equal(second.sessionId, first.sessionId);
      assert.equal(processes, 1, 'the job must stay in the same process');
    } finally {
      await executor.dispose();
      model.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}
