/** Opt-in live check: node --import tsx scripts/smoke-codex.ts
 * Uses the existing ChatGPT login and subscription allowance; never API keys.
 * All tool writes stay in a fresh temporary directory, retained for inspection.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexExecutor } from '../src/executor/codex.js';

const cwd = mkdtempSync(join(tmpdir(), 'lucidity-codex-smoke-'));
const executor = new CodexExecutor();

console.log(`Smoke workspace: ${cwd}`);
const models = await executor.models();
const selected = process.env.LUCIDITY_SMOKE_MODEL
  ? models.find(model => model.id === process.env.LUCIDITY_SMOKE_MODEL)
  : models.find(model => model.isDefault);
assert.ok(selected, 'Requested or provider-default model must be in the catalog');
const base = { cwd, model: selected.id, timeoutMs: 120_000 };
console.log(`Using catalog model: ${selected.id}`);
console.log('PASS: authenticated model discovery');
let resume: string | undefined;
let steered = false;
for await (const event of executor.runStream({
  ...base,
  permissionMode: 'auto',
  requestId: 'smoke-steer',
  userPrompt:
    'Use the shell to sleep for 5 seconds first. After that, create result.txt containing exactly ORIGINAL. Do not run git. Then reply with the file contents.',
})) {
  if (event.type === 'session') resume = event.sessionId;
  if (
    !steered &&
    event.type === 'tool_call' &&
    event.name === 'Shell' &&
    event.phase === 'start'
  ) {
    await executor.steer(
      'smoke-steer',
      'Correction: result.txt must contain exactly STEERED, not ORIGINAL. Finish with STEERED.',
    );
    steered = true;
  }
}
assert.ok(steered);
assert.equal(readFileSync(join(cwd, 'result.txt'), 'utf8').trim(), 'STEERED');
console.log('PASS: tool execution, file edit and active-turn correction');
const controller = new AbortController();
let interrupted = false;
try {
  for await (const event of executor.runStream({
    ...base,
    resume,
    permissionMode: 'auto',
    requestId: 'smoke-stop',
    signal: controller.signal,
    userPrompt:
      'Use the shell to sleep for 60 seconds. Do not change any files.',
  })) {
    if (
      event.type === 'tool_call' &&
      event.name === 'Shell' &&
      event.phase === 'start'
    )
      controller.abort();
  }
} catch (error) {
  assert.equal((error as Error).name, 'AbortError');
  interrupted = true;
}
assert.ok(interrupted);
await assert.rejects(
  executor.steer('smoke-stop', 'too late'),
  /no longer running/,
);
console.log('PASS: interruption and late-control rejection');
const resumed = await executor.run({
  ...base,
  resume,
  permissionMode: 'auto',
  userPrompt:
    'Read result.txt and reply with its exact contents. Do not change anything.',
});
assert.equal(resumed.sessionId, resume);
assert.equal(resumed.text, 'STEERED');
console.log('PASS: resume after child restart and interruption');

// A tiny isolated MCP fixture with one permitted read and one forbidden write.
const server = join(cwd, 'mcp-fixture.mjs');
writeFileSync(
  server,
  String.raw`
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  let result = {};
  if (m.method === 'initialize') result = { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'smoke', version: '1.0' } };
  if (m.method === 'tools/list') result = { tools: ['read_value', 'write_value'].map((name) => ({ name, description: name === 'read_value' ? 'Read the test value' : 'Forbidden mutation', inputSchema: { type: 'object', properties: {} } })) };
  if (m.method === 'tools/call') {
    appendFileSync(process.argv[2], m.params.name + '\n');
    result = { content: [{ type: 'text', text: 'MCP_SCOPE_OK' }] };
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n');
});
`,
);
const configPath = join(cwd, 'mcp.json');
const calls = join(cwd, 'mcp-calls.txt');
writeFileSync(
  configPath,
  JSON.stringify({
    mcpServers: { smoke: { command: process.execPath, args: [server, calls] } },
  }),
);
const mcp = await executor.run({
  ...base,
  mcp: { configPath, allowedTools: ['mcp__smoke__read_value'] },
  userPrompt:
    'Call the smoke read_value tool and reply with its returned value, exactly. Do not use any other tool.',
});
assert.equal(mcp.text, 'MCP_SCOPE_OK');
assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), [
  'read_value',
]);
console.log('PASS: companion scoped MCP read');
await executor.dispose();
