import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { DaemonConfig } from '../config.js';
import { buildLucidityMcpConfig } from './config.js';

test('automation tools require their own companion capability even when Tasks is enabled', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-capabilities-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = {
    apiKey: 'test',
    apiUrl: 'https://api.example.test',
    capabilities: { tasks: true, memory: false, connected: false },
  } as DaemonConfig;
  const taskOnly = buildLucidityMcpConfig(config, dir)!;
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
