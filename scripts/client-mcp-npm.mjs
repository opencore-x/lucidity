import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** No provider login/inference or real account: actual CLIs, MCP, and a local API fixture. */
export async function verifyClientMcp({ installed, consumer, Client, StdioClientTransport }) {
  const { createClientSetup } = await import(pathToFileURL(join(installed, 'dist/mcp/clients.js')).href);
  const home = join(consumer, 'client setup with spaces');
  const claudeHome = join(home, 'claude');
  const codexHome = join(home, 'codex');
  for (const dir of [home, claudeHome, codexHome]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(claudeHome, '.claude.json'), JSON.stringify({ mcpServers: { other: { type: 'stdio', command: 'node', args: ['unrelated.js'] } } }));
  writeFileSync(join(codexHome, 'config.toml'), '# Preserve me\n[mcp_servers.other]\ncommand = "node"\nargs = ["unrelated.js"]\n');
  let activeKey = 'luc_pc_package_fixture';
  let calls = 0;
  const api = createServer((req, res) => {
    calls++;
    res.setHeader('Content-Type', 'application/json');
    if (req.headers.authorization !== `Bearer ${activeKey}`) {
      res.writeHead(401); res.end(JSON.stringify({ error: 'Invalid credential' })); return;
    }
    res.end(JSON.stringify({ tasks: [] }));
  });
  await new Promise((resolve, reject) => { api.once('error', reject); api.listen(0, '127.0.0.1', resolve); });
  const configPath = join(home, 'connection.json');
  const connection = () => JSON.stringify({ apiKey: activeKey, apiUrl: `http://127.0.0.1:${api.address().port}` });
  writeFileSync(configPath, connection());
  try {
    const setup = createClientSetup({ home, configPath, env: { ...process.env, CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome, DISABLE_TELEMETRY: '1' } });
    assert.deepEqual((await setup.configure(['claude', 'codex'])).map(c => c.status), ['configured', 'configured']);
    const claudeText = readFileSync(join(claudeHome, '.claude.json'), 'utf8');
    const codexText = readFileSync(join(codexHome, 'config.toml'), 'utf8');
    assert.ok(!claudeText.includes(activeKey) && !codexText.includes(activeKey));
    // The official CLI may normalize TOML comments/formatting; server settings
    // and client preferences must survive regardless of that representation.
    assert.match(codexText, /\[mcp_servers.other\]/);
    assert.match(codexText, /args = \["unrelated.js"\]/);
    const saved = JSON.parse(claudeText).mcpServers.lucidity;
    assert.equal(JSON.parse(claudeText).mcpServers.other.args[0], 'unrelated.js');
    assert.deepEqual((await setup.configure(['claude', 'codex'])).map(c => c.status), ['configured', 'configured']);
    assert.equal(readFileSync(join(claudeHome, '.claude.json'), 'utf8'), claudeText);
    assert.equal(readFileSync(join(codexHome, 'config.toml'), 'utf8'), codexText);
    // Launch exactly what registration saved. A second launch reads a rotated key
    // without changing either client's settings. Inherited credentials cannot redirect it.
    for (let pass = 0; pass < 2; pass++) {
      activeKey += '_rotated'; writeFileSync(configPath, connection());
      const client = new Client({ name: 'client-registration-check', version: '1' });
      const transport = new StdioClientTransport({ ...saved, cwd: home, env: {
        LUCIDITY_API_KEY: 'luc_wrong_inherited', LUCIDITY_API_URL: 'http://127.0.0.1:1',
        LUCIDITY_NOTES_PATH: home, LUCIDITY_VAULT_PATH: home,
      }, stderr: 'pipe' });
      let stderr = '';
      transport.stderr?.on('data', chunk => { stderr += chunk.toString(); });
      const timeout = setTimeout(() => { void client.close(); }, 15000);
      try {
        await client.connect(transport);
        const { tools } = await client.listTools();
        assert.ok(tools.some(t => t.name === 'list_tasks'));
        assert.equal(tools.find(t => t.name === 'list_tasks').annotations?.readOnlyHint, true);
        assert.ok(!tools.some(t => t.name === 'remember'));
        const tasks = await client.callTool({ name: 'list_tasks', arguments: {} });
        assert.notEqual(tasks.isError, true);
        const notes = await client.callTool({ name: 'list_notes', arguments: {} });
        assert.equal(notes.isError, true);
        assert.match(JSON.stringify(notes), /Notes are not configured/);
        assert.ok(!stderr.includes(activeKey));
        if (pass === 1) {
          activeKey = 'luc_revoked';
          const denied = await client.callTool({ name: 'list_tasks', arguments: {} });
          assert.equal(denied.isError, true, 'Revocation must not fall back to inherited credentials');
        }
      } finally { clearTimeout(timeout); await client.close(); }
    }
    assert.equal(calls, 3);
    console.log('Standalone Claude Code/Codex registration verified: settings preserved, no copied secrets, MCP handshake and authenticated fixture requests, credential rotation, no local vault access.');
  } finally {
    api.closeAllConnections();
    await new Promise(resolve => api.close(resolve));
  }
}
