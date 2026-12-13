import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { rejectUnknownArguments } from './strictArguments.js';

async function connect(ignored: Record<string, readonly string[]> = {}) {
  const server = new McpServer({ name: 'fixture', version: '0.0.0' });
  rejectUnknownArguments(server, ignored);
  const seen: unknown[] = [];
  server.tool('list_things', 'Lists things.', { repo_id: z.string().optional(), limit: z.number().optional(), offset: z.number().optional() },
    { readOnlyHint: true }, args => { seen.push(args); return { content: [{ type: 'text' as const, text: 'ok' }] }; });
  server.tool('plain', { name: z.string() }, args => { seen.push(args); return { content: [{ type: 'text' as const, text: 'ok' }] }; });
  server.tool('no_args', {}, () => ({ content: [{ type: 'text' as const, text: 'ok' }] }));
  server.tool('bare', () => ({ content: [{ type: 'text' as const, text: 'ok' }] }));
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'fixture-client', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, seen };
}

async function failure(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError, true);
  return (result.content as Array<{ text: string }>)[0]!.text;
}

test('an unknown argument is rejected with its name and the valid ones', async () => {
  const { client, seen } = await connect();
  assert.match(await failure(client, 'list_things', { cursor: 'x' }),
    /Unknown argument \\?"cursor\\?" for list_things\. Valid: repo_id, limit, offset\. .*nextOffset/);
  assert.match(await failure(client, 'plain', { name: 'a', other: 1, more: 2 }),
    /Unknown arguments \\?"other\\?", \\?"more\\?" for plain\. Valid: name\./);
  assert.match(await failure(client, 'no_args', { x: 1 }), /Unknown argument \\?"x\\?" for no_args\. Valid: none\./);
  assert.deepEqual(seen, []);
});

test('known arguments, annotations and argument-less tools still work', async () => {
  const { client, seen } = await connect();
  const result = await client.callTool({ name: 'list_things', arguments: { limit: 2, offset: 4 } });
  assert.equal((result.content as Array<{ text: string }>)[0]!.text, 'ok');
  assert.deepEqual(seen, [{ limit: 2, offset: 4 }]);
  await client.callTool({ name: 'no_args', arguments: {} });
  await client.callTool({ name: 'bare' });
  const listed = (await client.listTools()).tools.find(tool => tool.name === 'list_things')!;
  assert.equal(listed.description, 'Lists things.');
  assert.equal(listed.annotations?.readOnlyHint, true);
  assert.equal((listed.inputSchema as { additionalProperties?: boolean }).additionalProperties, false);
});

test('an argument listed as ignored is dropped, others are still rejected', async () => {
  const { client, seen } = await connect({ plain: ['legacy'] });
  await client.callTool({ name: 'plain', arguments: { name: 'a', legacy: 1 } });
  assert.deepEqual(seen, [{ name: 'a' }]);
  assert.match(await failure(client, 'plain', { name: 'a', legacy: 1, typo: 2 }), /Unknown argument \\?"typo\\?" for plain/);
});
