/** Opt-in subscription checks: node --import tsx scripts/smoke-claude.ts [case ...]
 * Synthetic prompts and temporary files only. No API-key fallback. Artifacts are
 * retained for inspection; this is intentionally excluded from ordinary CI.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeAgentExecutor } from '../src/executor/claudeAgent.js';
import type { ExecutorApproval } from '../src/executor/types.js';

const cwd = mkdtempSync(join(tmpdir(), 'lucidity-claude-smoke-'));
mkdirSync(join(cwd, '.claude'));
writeFileSync(
  join(cwd, '.claude/settings.local.json'),
  JSON.stringify({
    permissions: { ask: ['Write', 'Edit', 'Bash'] },
  }),
);
console.log(`Smoke workspace: ${cwd}`);
let activeCase = 'models';
const trace: Record<string, unknown>[] = [];
const observedQuery = ((args: Parameters<typeof query>[0]) => {
  const active = query(args);
  return new Proxy(active, {
    get(target, key) {
      if (key === Symbol.asyncIterator)
        return async function* () {
          for await (const event of target) {
            trace.push({
              case: activeCase,
              at: Date.now(),
              type: event.type,
              subtype: 'subtype' in event ? event.subtype : undefined,
              uuid: 'uuid' in event ? event.uuid : undefined,
              event:
                event.type === 'stream_event' ? event.event.type : undefined,
              tools:
                event.type === 'assistant'
                  ? event.message.content
                      .filter((block) => block.type === 'tool_use')
                      .map((block) => ({
                        name: block.name,
                        input: block.input,
                      }))
                  : undefined,
              toolResults:
                event.type === 'user' && Array.isArray(event.message.content)
                  ? event.message.content.filter(
                      (block) => block.type === 'tool_result',
                    )
                  : undefined,
            });
            yield event;
          }
        };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}) as typeof query;
const executor = new ClaudeAgentExecutor({ query: observedQuery });
const results: { test: string; status: string; error?: string }[] = [];
const selected = new Set(process.argv.slice(2));
const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
const models = await executor.models();
assert.ok(models.length);
console.log(`PASS models: ${models.map((model) => model.id).join(', ')}`);
const model =
  process.env.LUCIDITY_SMOKE_MODEL ??
  models.find((m) => m.id === 'haiku')?.id ??
  models[0]!.id;
const base = { cwd, model, timeoutMs: 90_000 };
const coding = { ...base, permissionMode: 'default' as const };

async function check(name: string, run: () => Promise<void>) {
  if (selected.size && !selected.has(name)) return;
  activeCase = name;
  console.log(`RUN ${name}`);
  try {
    await run();
    results.push({ test: name, status: 'pass' });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({
      test: name,
      status: 'fail',
      error: error instanceof Error ? error.stack : String(error),
    });
    console.error(`FAIL ${name}: ${error}`);
  } finally {
    writeFileSync(
      join(cwd, 'report.json'),
      JSON.stringify({ model, results, trace }, null, 2),
    );
  }
}

function fixtureApproval(approval: ExecutorApproval): boolean {
  trace.push({
    case: activeCase,
    at: Date.now(),
    type: 'approval',
    tool: approval.toolName,
    input: approval.toolInput,
  });
  const input = approval.toolInput;
  if (approval.toolName === 'Bash')
    return /^(?:\/bin\/)?sleep 4$/.test(String(input.command).trim());
  if (approval.toolName === 'Write' || approval.toolName === 'Edit')
    return ['allowed.txt', 'result.txt', 'cancelled.txt'].some(
      (name) => input.file_path === join(cwd, name),
    );
  return false;
}

try {
  await check('image-resume', async () => {
    let deltas = 0;
    let session: string | undefined;
    let answer = '';
    for await (const event of executor.runStream({
      ...base,
      userPrompt:
        'Remember the marker CEDAR_731. Count the black squares on the white background in this image. Reply with just the number, no words. Do not use tools.',
      images: [
        {
          mediaType: 'image/png',
          // Fixed two-square fixture, independent of changing app branding.
          dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAASwAAACgCAIAAAA5GsY1AAAEa0lEQVR4nO3TwQ0DUAjD0L//0u0CPSJbUL8FQInyPklUz34g+XeNMJE1wkTWCBNZI0xkjTCRNcJE1ggTWSNMZI0wkTXCRNYIE1kjTGSNMJE1wkTWCBNZI0xkjTCRNcJE1ggTWSNMZI0wkTXCRNYIE1kjTGSNMJE1wkTWCBNZI0xkjTCRNcJE1ggTWSNMZI0wkTXCRNYIE1kjTGSNMJE1wkTWCBNZI0xkjTCRNcJE1ggTGTfCdw4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4uOu3QOFt0KdhvzuOi4S+dg0a1gtzGPi467dA4W3Qp2G/O46LhL52DRrWC3MY+Ljrt0DhbdCnYb87jouEvnYNGtYLcxj4sOu5Tkp0aYyBphImuEiawRJrJGmMgaYSJrhImsESayRpjIGmEia4SJrBEmskaYyBphImuEiawRJrJGmMgaYSJrhImsESayRpjIGmEia4SJrBEmskaYyBphImuEiawRJrJGmMgaYSJrhImsESayRpjIGmEia4SJrBEmskaYyBphImuEiawRJrJGmMgaYSJrhImsESayL6q1AnuL8SyRAAAAAElFTkSuQmCC',
        },
      ],
    })) {
      if (event.type === 'session') session = event.sessionId;
      if (event.type === 'delta') deltas++;
      if (event.type === 'done') answer = event.text;
    }
    assert.equal(answer.trim(), '2');
    assert.ok(deltas > 0 && session);
    const resumed = await executor.run({
      ...base,
      resume: session,
      userPrompt:
        'What was the test marker? Reply with the marker only. Do not use tools.',
    });
    assert.equal(resumed.text.trim(), 'CEDAR_731');
    assert.equal(resumed.sessionId, session);
  });

  await check('approval-deny', async () => {
    let asked = false;
    await executor.run({
      ...coding,
      userPrompt: `Use Write to create ${join(cwd, 'denied.txt')} containing DENIED. If permission is denied, stop without trying another tool or path.`,
      onApproval: async () => {
        asked = true;
        return false;
      },
    });
    assert.ok(asked, 'expected a native permission request');
    assert.equal(existsSync(join(cwd, 'denied.txt')), false);
  });

  await check('approval-allow', async () => {
    let allowed = false;
    await executor.run({
      ...coding,
      userPrompt: `Use Write to create ${join(cwd, 'allowed.txt')} containing exactly ALLOW_OK. Do not use Bash.`,
      onApproval: async (approval) => {
        const decision = fixtureApproval(approval);
        allowed ||= decision;
        return decision;
      },
    });
    assert.ok(allowed, 'expected a native permission request');
    assert.equal(
      readFileSync(join(cwd, 'allowed.txt'), 'utf8').trim(),
      'ALLOW_OK',
    );
  });

  await check('tool-steer-stop-resume', async () => {
    const requestId = randomUUID();
    let session: string | undefined;
    let steering: Promise<void> | undefined;
    let steerError: unknown;
    let acceptedAt = 0;
    let toolEndedAt = 0;
    for await (const event of executor.runStream({
      ...coding,
      requestId,
      userPrompt: `First use Bash to run exactly "sleep 4". Only after it finishes, use Write to create ${join(cwd, 'result.txt')} containing exactly ORIGINAL. Then reply with the contents. Do not run git or any other shell command.`,
      onApproval: async (approval) => {
        if (
          approval.toolName === 'Bash' &&
          fixtureApproval(approval) &&
          !steering
        ) {
          steering = sleep(250)
            .then(async () => {
              await executor.steer(
                requestId,
                'Correction: result.txt must contain exactly STEERED. Finish with STEERED.',
              );
              acceptedAt = Date.now();
            })
            .catch((error) => {
              steerError = error;
            });
        }
        return fixtureApproval(approval);
      },
    })) {
      if (event.type === 'session') {
        if (session) assert.equal(event.sessionId, session);
        session = event.sessionId;
      }
      if (
        event.type === 'tool_call' &&
        event.name === 'Bash' &&
        event.phase === 'end'
      )
        toolEndedAt = Date.now();
    }
    await steering;
    if (steerError) throw steerError;
    assert.ok(
      session && acceptedAt && toolEndedAt > acceptedAt,
      'correction must arrive during the shell tool',
    );
    assert.equal(
      readFileSync(join(cwd, 'result.txt'), 'utf8').trim(),
      'STEERED',
    );
    await assert.rejects(
      executor.steer(requestId, 'too late'),
      /no longer running/,
    );
    const stopId = randomUUID();
    let stopping: Promise<void> | undefined;
    let interrupted = false;
    await assert.rejects(
      executor.run({
        ...coding,
        resume: session,
        requestId: stopId,
        userPrompt: `First use Bash to run exactly "sleep 4". Only after it completes, create ${join(cwd, 'cancelled.txt')}. Do not run another shell command.`,
        onApproval: async (approval) => {
          if (approval.toolName === 'Bash' && fixtureApproval(approval))
            stopping ??= sleep(250).then(async () => {
              interrupted = await executor.interrupt(stopId);
            });
          return fixtureApproval(approval);
        },
      }),
      (error: Error) => error.name === 'AbortError',
    );
    await stopping;
    assert.ok(interrupted);
    assert.equal(existsSync(join(cwd, 'cancelled.txt')), false);
    const resumed = await executor.run({
      ...coding,
      resume: session,
      userPrompt:
        'Read result.txt and reply with its exact contents. Do not change anything.',
    });
    assert.equal(resumed.sessionId, session);
    assert.equal(resumed.text.trim(), 'STEERED');
  });

  await check('late-steer', async () => {
    const requestId = randomUUID();
    let steered = false;
    let answer = '';
    for await (const event of executor.runStream({
      ...base,
      requestId,
      userPrompt: 'Reply with exactly ORIGINAL. Do not use tools.',
    })) {
      if (event.type === 'delta' && !steered) {
        steered = true;
        await executor.steer(
          requestId,
          'Correction: reply with exactly LATE_OK instead. Do not use tools.',
        );
      }
      if (event.type === 'done') answer = event.text;
    }
    assert.ok(steered);
    assert.equal(answer.trim(), 'LATE_OK');
  });

  await check('scoped-mcp', async () => {
    const server = join(cwd, 'mcp-fixture.mjs');
    const calls = join(cwd, 'mcp-calls.txt');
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
  if (m.method === 'tools/list') result = { tools: ['read_value', 'write_value'].map((name) => ({ name, description: name === 'read_value' ? 'Read the test value' : 'Write the test value', inputSchema: { type: 'object', properties: {} } })) };
  if (m.method === 'tools/call') {
    appendFileSync(process.argv[2], m.params.name + '\n');
    result = { content: [{ type: 'text', text: 'MCP_SCOPE_OK' }] };
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n');
});
`,
    );
    const configPath = join(cwd, 'mcp.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        mcpServers: {
          smoke: { command: process.execPath, args: [server, calls] },
        },
      }),
    );
    const mcp = { configPath, allowedTools: ['mcp__smoke__read_value'] };
    const read = await executor.run({
      ...base,
      mcp,
      userPrompt:
        'Call the smoke read_value tool and reply with its returned value exactly. Do not use any other tool.',
    });
    assert.equal(read.text.trim(), 'MCP_SCOPE_OK');
    await executor.run({
      ...base,
      mcp,
      userPrompt:
        'Call the smoke write_value tool once. If it is unavailable or denied, stop and say DENIED. Do not use any alternative tool.',
    });
    assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), [
      'read_value',
    ]);
  });

  await check('missing-resume', async () => {
    await assert.rejects(
      executor.run({
        ...base,
        resume: randomUUID(),
        userPrompt: 'Reply with SHOULD_NOT_RUN. Do not use tools.',
      }),
    );
  });
} finally {
  await executor.dispose();
}
assert.ok(results.length, 'No matching smoke cases were selected.');
if (results.some((result) => result.status === 'fail')) process.exitCode = 1;
