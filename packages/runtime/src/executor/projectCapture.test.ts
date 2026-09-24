import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeAgentOptions } from './claudeAgent.js';
import { codexRunConfig } from './codex.js';

test('project planning disables inherited integrations and does not load MCP configuration', () => {
  const input = {
    userPrompt: 'Interpret a project',
    noTools: true,
    mcp: {
      configPath: '/must-not-be-read.json',
      allowedTools: ['mcp__tasks__create'],
    },
  };
  const claude = claudeAgentOptions(input);
  assert.deepEqual(claude.tools, []);
  assert.deepEqual(claude.allowedTools, []);
  assert.deepEqual(claude.settingSources, []);
  assert.deepEqual(claude.mcpServers, {});
  const codex = codexRunConfig(input, {
    mcp_servers: { personal: { command: 'private-mcp' } },
    plugins: { personal: {} },
  });
  assert.equal(codex['features.shell_tool'], false);
  assert.equal(codex['features.hooks'], false);
  assert.equal(codex.web_search, 'disabled');
  assert.deepEqual(codex.mcp_servers, {
    personal: { command: 'private-mcp', enabled: false },
  });
  assert.deepEqual(codex.plugins, { personal: { enabled: false } });
});
