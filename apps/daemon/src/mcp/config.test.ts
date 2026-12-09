import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { DaemonConfig } from '../config.js';
import { buildCodingMcpConfig, buildLucidityMcpConfig, buildInvocationMcpConfig, scopeCodingMcpConfig } from './config.js';

test('coding exposes the Lucidity tool catalog even when companion tasks are off', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-coding-mcp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const memory of [false, true]) {
    const config = {
      apiKey: 'test', apiUrl: 'https://api.example.test',
      notesPath: join(dir, 'notes'), vaultPath: join(dir, 'memory'),
      repos: [{ id: 'app', path: join(dir, 'app') }], repoRoots: [join(dir, 'repos')],
      capabilities: { tasks: false, memory, connected: false, automations: false },
    } as DaemonConfig;
    const wiring = buildCodingMcpConfig(config, dir);
    assert.deepEqual(wiring.allowedTools, ['mcp__lucidity__*']);
    const { lucidity } = JSON.parse(readFileSync(wiring.configPath, 'utf8')).mcpServers;
    assert.equal(lucidity.env.LUCIDITY_API_KEY, config.apiKey);
    assert.equal(lucidity.env.LUCIDITY_NOTES_PATH, config.notesPath);
    assert.equal(lucidity.env.LUCIDITY_VAULT_PATH, memory ? config.vaultPath : '');
    assert.ok(lucidity.env.LUCIDITY_DAEMON_CONFIG_PATH);
    assert.ok(lucidity.env.LUCIDITY_RECALL_CONFIG_PATH);
    assert.equal(lucidity.env.LUCIDITY_WORKTREE_TOOLS, '1');
    assert.deepEqual(JSON.parse(lucidity.env.LUCIDITY_ARTIFACT_SOURCE_ROOTS).slice(0, 2), [join(dir, 'app'), join(dir, 'repos')]);
    assert.equal(statSync(wiring.configPath).mode & 0o777, 0o600);
    if (!memory) assert.equal(buildLucidityMcpConfig(config, dir), undefined);
  }
});

test('automation tools require their own companion capability even when Tasks is enabled', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-capabilities-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = {
    apiKey: 'test',
    apiUrl: 'https://api.example.test',
    capabilities: { tasks: true, memory: false, connected: false },
  } as DaemonConfig;
  const taskOnly = buildLucidityMcpConfig(config, dir)!;
  assert.equal(JSON.parse(readFileSync(taskOnly.configPath, 'utf8')).mcpServers.lucidity.env.LUCIDITY_RECALL_CONFIG_PATH, '');
  assert.equal(
    JSON.parse(readFileSync(taskOnly.configPath, 'utf8')).mcpServers.lucidity
      .env.LUCIDITY_DAEMON_CONFIG_PATH,
    undefined,
  );
  const automationsOnly = buildLucidityMcpConfig(
    {
      ...config,
      capabilities: {
        tasks: false,
        memory: false,
        connected: false,
        automations: true,
      },
    },
    dir,
  )!;
  assert.deepEqual(automationsOnly.allowedTools, [
    'mcp__lucidity__get_automations',
    'mcp__lucidity__get_automation_run',
    'mcp__lucidity__manage_automation',
    'mcp__lucidity__list_webhook_automations',
    'mcp__lucidity__manage_webhook_automation',
  ]);
  assert.ok(
    JSON.parse(readFileSync(automationsOnly.configPath, 'utf8')).mcpServers
      .lucidity.env.LUCIDITY_DAEMON_CONFIG_PATH,
  );
  assert.equal(
    buildLucidityMcpConfig(
      {
        ...config,
        capabilities: { tasks: false, memory: false, connected: false },
      },
      dir,
    ),
    undefined,
  );
});

test('shared invocations expose the full configured catalog using only the captured account', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-invocation-mcp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = { apiKey: 'invoking-account', apiUrl: 'https://invoker.invalid',
    notesPath: join(dir, 'notes'), vaultPath: join(dir, 'memory'), repos: [], repoRoots: [],
    capabilities: { tasks: false, memory: false, connected: false, automations: false },
  } as unknown as DaemonConfig;
  const wiring = buildInvocationMcpConfig(config, dir);
  assert.deepEqual(wiring.allowedTools, ['mcp__lucidity__*']);
  const servers = JSON.parse(readFileSync(wiring.configPath, 'utf8')).mcpServers;
  assert.deepEqual(Object.keys(servers), ['lucidity']);
  assert.equal(servers.lucidity.env.LUCIDITY_API_KEY, config.apiKey);
  assert.equal(servers.lucidity.env.LUCIDITY_API_URL, config.apiUrl);
  assert.equal(servers.lucidity.env.LUCIDITY_NOTES_PATH, config.notesPath);
  assert.equal(servers.lucidity.env.LUCIDITY_VAULT_PATH, '');
  assert.ok(servers.lucidity.env.LUCIDITY_DAEMON_CONFIG_PATH);
  assert.ok(servers.lucidity.env.LUCIDITY_ARTIFACT_SOURCE_ROOTS);
  assert.equal(servers.lucidity.env.LUCIDITY_RECALL_CONFIG_PATH, '');
  assert.equal(statSync(wiring.configPath).mode & 0o777, 0o600);
});

test('repository MCP configs cannot overwrite another session or scope companion and shared chats', t => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-repo-scope-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = { apiKey: 'fixture', apiUrl: 'https://fixture.invalid', repos: [], repoRoots: [],
    capabilities: { tasks: true, memory: true } } as unknown as DaemonConfig;
  const base = buildCodingMcpConfig(config, dir);
  const a = scopeCodingMcpConfig(base, 'one/app'), b = scopeCodingMcpConfig(base, 'two/app');
  const env = (path: string) => JSON.parse(readFileSync(path, 'utf8')).mcpServers.lucidity.env;
  assert.notEqual(a.configPath, b.configPath);
  assert.equal(env(a.configPath).LUCIDITY_RECALL_REPO_ID, 'one/app');
  assert.equal(env(b.configPath).LUCIDITY_RECALL_REPO_ID, 'two/app');
  assert.equal(scopeCodingMcpConfig(base, 'one/app').configPath, a.configPath);
  assert.equal(statSync(a.configPath).mode & 0o777, 0o600);
  assert.equal(env(base.configPath).LUCIDITY_RECALL_REPO_ID, undefined);
  const first = scopeCodingMcpConfig(base, 'one/app', 'a'.repeat(64));
  const second = scopeCodingMcpConfig(base, 'one/app', 'b'.repeat(64));
  assert.notEqual(first.configPath, second.configPath);
  assert.equal(env(first.configPath).LUCIDITY_AGENT_SOURCE_ID, 'a'.repeat(64));
  assert.equal(env(second.configPath).LUCIDITY_AGENT_SOURCE_ID, 'b'.repeat(64));
  assert.equal(env(base.configPath).LUCIDITY_AGENT_SOURCE_ID, '');
  assert.equal(env(scopeCodingMcpConfig(first, 'one/app').configPath).LUCIDITY_AGENT_SOURCE_ID, '');
  assert.equal(env(buildLucidityMcpConfig(config, dir)!.configPath).LUCIDITY_RECALL_REPO_ID, undefined);
  const summary = scopeCodingMcpConfig(base, 'one/app', undefined, undefined, 'current-turn');
  assert.equal(env(summary.configPath).LUCIDITY_SUMMARY_REQUEST_ID, 'current-turn');
  assert.equal(env(summary.configPath).LUCIDITY_MEMORY_REQUEST_ID, 'current-turn');
  assert.equal(env(scopeCodingMcpConfig(summary, 'one/app').configPath).LUCIDITY_MEMORY_REQUEST_ID, '');
  assert.equal(env(summary.configPath).LUCIDITY_TITLE_REQUEST_ID, '');
  assert.equal(env(scopeCodingMcpConfig(summary, 'one/app').configPath).LUCIDITY_SUMMARY_REQUEST_ID, '');
  assert.equal(env(base.configPath).LUCIDITY_SUMMARY_REQUEST_ID, undefined);
  const shared = buildInvocationMcpConfig(config, dir);
  assert.deepEqual(scopeCodingMcpConfig(shared, 'one/app'), shared);
  assert.deepEqual(scopeCodingMcpConfig(shared, 'one/app', 'a'.repeat(64)), shared);
});
