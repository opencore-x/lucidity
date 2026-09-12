import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createClientSetup } from './clients.js';
import { pairedMcpEnvironment } from './pairedConfig.js';

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'lucidity mcp clients '));
  const claude = join(home, 'claude');
  const codex = join(home, 'codex');
  mkdirSync(claude);
  mkdirSync(codex);
  const configPath = join(home, 'connection.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      apiKey: 'luc_pc_testcredential',
      apiUrl: 'https://api.lucidity.my',
    }),
  );
  const launcherPath = join(home, 'paired entry.js');
  writeFileSync(launcherPath, '// Test fixture, never executed.');
  const env = {
    ...process.env,
    CLAUDE_CONFIG_DIR: claude,
    CODEX_HOME: codex,
    PATH: '',
    Path: '',
  };
  const setup = createClientSetup({ home, env, configPath, launcherPath });
  return {
    home,
    claude,
    codex,
    configPath,
    setup,
    env,
    launcherPath,
    close: () => rmSync(home, { recursive: true, force: true }),
  };
}

it('official CLIs add both user connections without secrets and preserve unrelated settings; repeat is a no-op', async () => {
  const f = fixture();
  try {
    const unrelated = {
      command: 'node',
      args: ['other.js'],
      env: { SOME_KEY: 'private-other-key' },
    };
    writeFileSync(
      join(f.claude, '.claude.json'),
      JSON.stringify({ customSetting: true, mcpServers: { other: unrelated } }),
    );
    writeFileSync(
      join(f.codex, 'config.toml'),
      '# Keep this comment\nmodel = "test-model"\n[mcp_servers.other]\ncommand = "node"\nargs = ["other.js"]\n',
    );
    assert.deepEqual(
      (await f.setup.inspect()).map((c) => c.status),
      ['available', 'available'],
    );
    const results = await f.setup.configure(['claude', 'codex']);
    assert.deepEqual(
      results.map((c) => c.status),
      ['configured', 'configured'],
    );
    const claudeText = readFileSync(join(f.claude, '.claude.json'), 'utf8');
    const claude = JSON.parse(claudeText);
    assert.equal(claude.customSetting, true);
    assert.deepEqual(claude.mcpServers.other, unrelated);
    assert.deepEqual(claude.mcpServers.lucidity.args, [
      f.launcherPath,
      '--config',
      f.configPath,
    ]);
    const codexText = readFileSync(join(f.codex, 'config.toml'), 'utf8');
    assert.match(codexText, /# Keep this comment/);
    assert.match(codexText, /model = "test-model"/);
    assert.match(codexText, /\[mcp_servers.other\]/);
    for (const text of [claudeText, codexText, JSON.stringify(results)])
      assert.ok(!text.includes('luc_pc_testcredential'));
    assert.deepEqual(
      (await f.setup.configure(['claude', 'codex', 'claude'])).map(
        (c) => c.status,
      ),
      ['configured', 'configured'],
    );
    assert.equal(
      readFileSync(join(f.claude, '.claude.json'), 'utf8'),
      claudeText,
    );
    assert.equal(readFileSync(join(f.codex, 'config.toml'), 'utf8'), codexText);
  } finally {
    f.close();
  }
});

it('keeps existing, disabled and malformed client configurations intact, including on partial success', async () => {
  const f = fixture();
  try {
    const original = '{"mcpServers":{"lucidity":null}}';
    writeFileSync(join(f.claude, '.claude.json'), original);
    let result = await f.setup.configure(['claude', 'codex']);
    assert.deepEqual(
      result.map((c) => c.status),
      ['conflict', 'configured'],
    );
    assert.equal(
      readFileSync(join(f.claude, '.claude.json'), 'utf8'),
      original,
    );
    let codex = readFileSync(join(f.codex, 'config.toml'), 'utf8').replace(
      '[mcp_servers.lucidity]',
      '[mcp_servers.lucidity]\nenabled = false',
    );
    writeFileSync(join(f.codex, 'config.toml'), codex);
    assert.equal((await f.setup.configure(['codex']))[0]?.status, 'conflict');
    assert.equal(readFileSync(join(f.codex, 'config.toml'), 'utf8'), codex);
    writeFileSync(join(f.claude, '.claude.json'), '{invalid secret-never-echo');
    codex = 'invalid secret-never-echo = [';
    writeFileSync(join(f.codex, 'config.toml'), codex);
    result = await f.setup.configure(['claude', 'codex']);
    assert.deepEqual(
      result.map((c) => c.status),
      ['error', 'error'],
    );
    assert.ok(!JSON.stringify(result).includes('secret-never-echo'));
    assert.equal(
      readFileSync(join(f.claude, '.claude.json'), 'utf8'),
      '{invalid secret-never-echo',
    );
    assert.equal(readFileSync(join(f.codex, 'config.toml'), 'utf8'), codex);
  } finally {
    f.close();
  }
});

it('missing clients, a missing credential, and concurrent registration never write client settings', async () => {
  const f = fixture();
  try {
    rmSync(f.codex, { recursive: true });
    assert.deepEqual(
      (await f.setup.inspect()).map((c) => c.status),
      ['missing', 'missing'],
    );
    assert.deepEqual(
      (await f.setup.configure(['claude', 'codex'])).map((c) => c.status),
      ['missing', 'missing'],
    );
    assert.equal(existsSync(f.codex), false);
    writeFileSync(join(f.home, 'mcp-setup.lock'), String(process.pid));
    await assert.rejects(f.setup.configure(['claude']), /already running/);
    rmSync(join(f.home, 'mcp-setup.lock'));
    writeFileSync(f.configPath, '{}');
    await assert.rejects(
      f.setup.configure(['claude']),
      /connection is missing/,
    );
    assert.equal(existsSync(join(f.claude, '.claude.json')), false);
  } finally {
    f.close();
  }
});

it('the MCP launcher reads the current credential and validates its destination without exposing either in errors', () => {
  const f = fixture();
  try {
    assert.equal(
      pairedMcpEnvironment(f.configPath).LUCIDITY_API_KEY,
      'luc_pc_testcredential',
    );
    writeFileSync(
      f.configPath,
      JSON.stringify({
        apiKey: 'luc_rotated',
        apiUrl: 'http://127.0.0.1:3456',
      }),
    );
    assert.deepEqual(pairedMcpEnvironment(f.configPath), {
      LUCIDITY_API_KEY: 'luc_rotated',
      LUCIDITY_API_URL: 'http://127.0.0.1:3456',
    });
    for (const apiUrl of [
      'http://external.test',
      'https://user:secret@example.test',
      'https://example.test/key',
      'file:///tmp/test',
    ]) {
      writeFileSync(
        f.configPath,
        JSON.stringify({ apiKey: 'luc_private', apiUrl }),
      );
      assert.throws(
        () => pairedMcpEnvironment(f.configPath),
        (error) =>
          error instanceof Error &&
          !error.message.includes('private') &&
          !error.message.includes(apiUrl),
      );
    }
    writeFileSync(f.configPath, 'not-json-secret');
    assert.throws(
      () => pairedMcpEnvironment(f.configPath),
      /Run lucidity setup/,
    );
  } finally {
    f.close();
  }
});
