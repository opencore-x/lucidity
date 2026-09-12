import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

/** Exercise the real entry point from outside the repo, as a desktop client does.
 * Fake credentials and isolated vaults keep tests away from the user's data. */
async function connect(
  t: TestContext,
  options: { notes?: boolean; memory?: boolean } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-mcp-'));
  const client = new Client({ name: 'lucidity-mcp-test', version: '1.0.0' });
  t.after(async () => {
    try {
      await client.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      '--import',
      import.meta.resolve('tsx'),
      fileURLToPath(new URL('./index.ts', import.meta.url)),
    ],
    cwd: root,
    env: {
      LUCIDITY_API_KEY: 'luc_test_key_not_a_real_credential',
      LUCIDITY_API_URL: 'http://127.0.0.1:1',
      LUCIDITY_NOTES_PATH: options.notes ? root : '',
      LUCIDITY_VAULT_PATH: options.memory ? root : '',
    },
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  try {
    await client.connect(transport);
  } catch (error) {
    throw new Error(`MCP startup failed: ${stderr}`, { cause: error });
  }
  return { client, root };
}

test(
  'stdio initialization exposes instructions and annotated tools without Claude configuration',
  { timeout: 15_000 },
  async (t) => {
    const { client } = await connect(t);
    assert.equal(client.getServerVersion()?.name, 'lucidity');
    const instructions = client.getInstructions();
    assert.ok(instructions);
    assert.ok(
      instructions.length <= 512,
      'discovery guidance must fit the documented preview',
    );
    assert.match(instructions, /complete_task toggles/);

    const { tools } = await client.listTools();
    assert.equal(tools.length, 29);
    assert.ok(!tools.some((tool) => tool.name === 'read_memory'));
    const reads = new Set([
      'get_task',
      'list_tasks',
      'list_projects',
      'list_milestones',
      'get_milestone_progress',
      'list_comments',
      'get_today',
      'get_week',
      'search',
      'get_task_stats',
      'get_unreviewed_tasks',
      'list_notes',
      'read_note',
      'search_notes',
    ]);
    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, 'object', tool.name);
      assert.equal(tool.annotations?.openWorldHint, false, tool.name);
      assert.equal(
        tool.annotations?.readOnlyHint,
        reads.has(tool.name),
        tool.name,
      );
    }
    for (const name of [
      'complete_task',
      'delete_task',
      'merge_milestones',
      'write_note',
      'edit_note',
    ]) {
      const tool = tools.find((tool) => tool.name === name)!;
      assert.equal(tool.annotations?.destructiveHint, true, name);
      assert.equal(tool.annotations?.idempotentHint, false, name);
    }
  },
);

test(
  'missing configuration and invalid task arguments are MCP tool errors',
  { timeout: 15_000 },
  async (t) => {
    const { client } = await connect(t);
    for (const name of ['list_notes', 'get_task']) {
      const result = await client.callTool({ name, arguments: {} });
      assert.equal(result.isError, true, name);
    }
    // A tool error must leave the connection usable.
    assert.ok((await client.listTools()).tools.length > 0);
  },
);

test(
  'note failures are distinguishable from successful local writes',
  { timeout: 15_000 },
  async (t) => {
    const { client, root } = await connect(t, { notes: true });
    const created = await client.callTool({
      name: 'write_note',
      arguments: { path: 'test.md', content: 'Original' },
    });
    assert.equal(created.isError, false);

    const duplicate = await client.callTool({
      name: 'write_note',
      arguments: { path: 'test.md', content: 'Replacement' },
    });
    assert.equal(duplicate.isError, true);
    assert.equal(readFileSync(join(root, 'test.md'), 'utf8'), 'Original');

    const edited = await client.callTool({
      name: 'edit_note',
      arguments: {
        path: 'test.md',
        oldString: 'Original',
        newString: 'Edited',
      },
    });
    assert.equal(edited.isError, false);
    assert.equal(readFileSync(join(root, 'test.md'), 'utf8'), 'Edited');

    const missing = await client.callTool({
      name: 'read_note',
      arguments: { path: 'missing.md' },
    });
    assert.equal(missing.isError, true);
  },
);

test(
  'opt-in memory advertises its scope and surfaces read failures',
  { timeout: 15_000 },
  async (t) => {
    const { client, root } = await connect(t, { memory: true });
    const { tools } = await client.listTools();
    assert.equal(tools.length, 32);
    for (const name of ['read_memory', 'remember', 'forget']) {
      const tool = tools.find((tool) => tool.name === name)!;
      assert.equal(tool.annotations?.openWorldHint, false, name);
      assert.equal(
        tool.annotations?.readOnlyHint,
        name === 'read_memory',
        name,
      );
    }
    const remembered = await client.callTool({
      name: 'remember',
      arguments: { fact: 'Uses Lucidity' },
    });
    assert.equal(remembered.isError, false);
    assert.match(
      readFileSync(join(root, 'MEMORY.md'), 'utf8'),
      /Uses Lucidity/,
    );

    // An unreadable memory file must not be reported as empty memory.
    rmSync(join(root, 'MEMORY.md'));
    mkdirSync(join(root, 'MEMORY.md'));
    const failed = await client.callTool({
      name: 'read_memory',
      arguments: {},
    });
    assert.equal(failed.isError, true);
  },
);
