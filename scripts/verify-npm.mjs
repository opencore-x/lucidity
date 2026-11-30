import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyClientMcp } from './client-mcp-npm.mjs';
import { assertRuntimePackagePaths, tarListingPaths } from './npm-runtime-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const workerDirectory = process.env.LUCIDITY_NPM_VERIFY_WORKER_DIRECTORY;
// Loaded native modules stay locked on Windows until their process exits.
if (process.platform === 'win32' && !workerDirectory) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'lucidity-npm-smoke-')));
  try {
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
      stdio: 'inherit',
      env: { ...process.env, LUCIDITY_NPM_VERIFY_WORKER_DIRECTORY: directory },
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  process.exit(process.exitCode ?? 0);
}
const manifest = JSON.parse(readFileSync(join(root, 'npm/package.json'), 'utf8'));
const args = process.argv.slice(2);
const local = args.includes('--local');
const published = args.includes('--published');
const spec = published
  ? `${manifest.name}@${manifest.version}`
  : resolve(args.find((arg) => !arg.startsWith('--')) ?? join(root, `dist/npm/opencorelabs-lucidity-${manifest.version}.tgz`));
const consumer = workerDirectory ?? realpathSync(mkdtempSync(join(tmpdir(), 'lucidity-npm-smoke-')));
let cache = join(consumer, '.npm-cache');
const npm = process.env.npm_execpath;
if (!npm?.endsWith('npm-cli.js')) throw new Error('Run this script with npm run verify:npm.');

async function publishedMetadata() {
  // npm scans new publications before making them installable. A successful
  // publish can therefore precede public metadata by several minutes.
  for (let attempt = 0; ; attempt++) {
    try {
      return JSON.parse(execFileSync(process.execPath, [npm, 'view', spec, '--json', '--registry=https://registry.npmjs.org/', '--cache', cache, '--prefer-online', '--fetch-retries=0', '--fetch-timeout=15000'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }));
    } catch (error) {
      let code;
      try { code = JSON.parse(error.stdout).error?.code; } catch { /* Preserve unexpected failures below. */ }
      if (code !== 'E404' || attempt >= 30) throw error;
      console.log(`Registry metadata is not available yet; waiting 30 seconds for npm publication processing (${attempt + 1}/30).`);
      await delay(30_000);
    }
  }
}

try {
  if (process.env.LUCIDITY_NPM_VERIFY_CACHE) {
    const requested = resolve(process.env.LUCIDITY_NPM_VERIFY_CACHE);
    let existing = requested;
    while (!existsSync(existing)) existing = dirname(existing);
    // Resolve existing ancestors too, so a symlink cannot hide a disposable cache.
    cache = join(realpathSync(existing), relative(existing, requested));
    const fromConsumer = relative(consumer, cache);
    if (!fromConsumer || (!isAbsolute(fromConsumer) && fromConsumer !== '..' && !fromConsumer.startsWith(`..${sep}`))) {
      throw new Error('LUCIDITY_NPM_VERIFY_CACHE must be outside the temporary installation.');
    }
  }
  if (published) {
    const metadata = await publishedMetadata();
    const expected = JSON.parse(readFileSync(join(root, 'dist/npm/pack-report.json'), 'utf8'));
    assert.equal(metadata.name, manifest.name);
    assert.equal(metadata.version, manifest.version);
    assert.equal(metadata.dist.integrity, expected.integrity, 'Published archive must match the verified local archive');
    console.log(`Registry verified: ${metadata.name}@${metadata.version}; archive integrity matches.`);
  }
  if (!published) {
    const paths = tarListingPaths(execFileSync('tar', ['-tzf', spec], { encoding: 'utf8' }));
    assertRuntimePackagePaths(paths.map(path => path.replace(/^package\//, '')));
  }
  const registryOptions = ['--registry=https://registry.npmjs.org/', '--cache', cache, '--prefer-online'];
  execFileSync(process.execPath, [npm, 'install', ...(local ? [] : ['--global']), '--prefix', consumer, spec, ...registryOptions, '--ignore-scripts', '--package-lock=false', '--no-audit', '--no-fund'], { stdio: 'inherit' });
  const modules = join(consumer, !local && process.platform !== 'win32' ? 'lib/node_modules' : 'node_modules');
  const bin = local ? join(modules, '.bin') : process.platform === 'win32' ? consumer : join(consumer, 'bin');
  const installed = join(modules, '@opencorelabs/lucidity');
  const installedManifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  assert.equal(installedManifest.name, manifest.name);
  assert.equal(installedManifest.version, manifest.version);
  const cli = join(installed, 'bin/lucidity.js');
  const require = createRequire(join(installed, 'package.json'));
  const help = execFileSync(process.execPath, [cli, '--help'], { cwd: consumer, encoding: 'utf8' });
  assert.match(help, /Run the MCP server over stdio/);
  assert.match(help, /Open guided computer setup/);
  // Load the packaged update command graph without preparing or starting a service.
  const updateHelp = spawnSync(process.execPath, [cli, 'updates', 'unknown', 'unused.json'], {
    cwd: consumer, encoding: 'utf8', timeout: 10_000,
  });
  assert.equal(updateHelp.status, 1);
  assert.match(updateHelp.stderr, /Usage: lucidity updates prepare\|setup\|install\|migrate\|run\|status/);
  const { RuntimeStore } = await import(pathToFileURL(join(installed, 'dist/runtimeStore.js')).href);
  const ledgerPath = join(consumer, 'run-ledger.sqlite');
  const ledger = new RuntimeStore(ledgerPath);
  ledger.append('package-check', { type: 'done', requestId: 'package-check', text: 'Stored' });
  ledger.close();
  const reopened = new RuntimeStore(ledgerPath);
  assert.equal(reopened.read('package-check').frames.at(-1).text, 'Stored');
  reopened.close();
  // The remote editor loads node-pty lazily. Importing the daemon alone cannot
  // prove its native binary/helper survived a clean --ignore-scripts install.
  const { WorkspaceTerminals } = await import(pathToFileURL(join(installed, 'dist/editor/terminals.js')).href);
  const terminals = new WorkspaceTerminals({ shell: process.platform === 'win32' ? undefined : '/bin/sh' });
  try {
    await terminals.run('package-terminal', consumer, process.platform === 'win32'
      ? "Write-Output 'lucidity-package-terminal'" : "printf 'lucidity-package-terminal\\n'");
    for (let attempt = 0; attempt < 100 && terminals.read('package-terminal', 'run').running; attempt++) await delay(50);
    const terminal = terminals.read('package-terminal', 'run');
    assert.equal(terminal.running, false, 'Packaged native terminal must exit');
    assert.equal(terminal.exitCode, 0);
    assert.match(terminal.output, /lucidity-package-terminal/);
    console.log(`Packaged native terminal verified on ${process.platform}/${process.arch}.`);
  } finally { terminals.close(); }
  const { createSetupServer } = await import(pathToFileURL(join(installed, 'dist/setup/server.js')).href);
  const setup = await createSetupServer({ directory: join(consumer, 'setup-check') });
  try {
    const response = await fetch(setup.origin);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Let’s get connected/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  } finally {
    setup.server.closeAllConnections();
    await new Promise((resolve) => setup.server.close(resolve));
  }
  assert.equal(execFileSync(process.execPath, [cli, '--version'], { cwd: consumer, encoding: 'utf8' }).trim(), manifest.version);
  const { cliEntry } = await import(pathToFileURL(join(installed, 'dist/install.js')).href);
  // This is the entry written by the macOS installer. A shortcut straight to
  // dist/index.js treats --version as foreground startup instead of answering.
  assert.equal(execFileSync(process.execPath, [cliEntry(), '--version'], {
    cwd: consumer, encoding: 'utf8', timeout: 10_000,
  }).trim(), manifest.version);

  for (const name of ['lucidity', 'lucidity-daemon', 'lucidity-mcp']) {
    assert.ok(existsSync(join(bin, `${name}${process.platform === 'win32' ? '.cmd' : ''}`)));
  }
  assert.ok(existsSync(join(installed, 'dist/assets/lucid-icon.png')));
  const speechHelper = join(installed, 'dist/assets/speech/lucidity-speech');
  if (existsSync(speechHelper)) {
    assert.equal(existsSync(join(installed, 'native/speech')), false);
    assert.ok(existsSync(join(installed, 'dist/assets/speech/licenses/FluidAudio/LICENSE')));
    if (process.platform === 'darwin' && process.arch === 'arm64') {
      const reply = execFileSync(speechHelper, [], {
        input: JSON.stringify({ id: 'package-check', model: 'invalid', path: '', modelDirectory: '' }) + '\n',
        encoding: 'utf8', timeout: 10_000, stdio: ['pipe', 'pipe', 'pipe'],
      });
      assert.deepEqual(JSON.parse(reply), { id: 'package-check', error: 'Unknown Parakeet model.' });
      console.log('Packaged speech helper starts and replies without downloading a model.');
    }
  }

  for (const name of ['shared', 'decisions', 'runtime', 'notes', 'mcp-server']) {
    assert.ok(require.resolve(`@lucidity/${name}`).startsWith(consumer), `${name} must resolve inside the installation`);
  }
  const runtime = await import(pathToFileURL(require.resolve('@lucidity/runtime')).href);
  assert.match(runtime.loadDefaultPersona(), /Lucid/);

  const runtimeRequire = createRequire(require.resolve('@lucidity/runtime'));
  // External dependencies belong to the public manifest in the distribution;
  // compare its provider pins against the source runtime's requirements.
  const runtimeManifest = JSON.parse(readFileSync(join(root, 'packages/runtime/package.json'), 'utf8'));
  for (const name of ['@anthropic-ai/claude-agent-sdk', '@openai/codex']) {
    assert.equal(installedManifest.dependencies[name], runtimeManifest.dependencies[name]);
  }
  const sdkEntry = runtimeRequire.resolve('@anthropic-ai/claude-agent-sdk');
  const sdkRequire = createRequire(sdkEntry);
  const sdkManifest = JSON.parse(readFileSync(join(dirname(sdkEntry), 'package.json'), 'utf8'));
  const musl = process.platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime ? '-musl' : '';
  const nativeName = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${musl}`;
  const nativeManifestPath = sdkRequire.resolve(`${nativeName}/package.json`);
  // Bundled global installs once lost npm's optional/platform flags and fetched
  // every provider binary. A foreign OS must remain absent, even if our own runs.
  const foreignPlatform = process.platform === 'linux' ? 'win32' : 'linux';
  assert.throws(() => sdkRequire.resolve(`@anthropic-ai/claude-agent-sdk-${foreignPlatform}-x64/package.json`), { code: 'MODULE_NOT_FOUND' });
  assert.equal(JSON.parse(readFileSync(nativeManifestPath, 'utf8')).version, runtimeManifest.dependencies['@anthropic-ai/claude-agent-sdk']);
  const versionOptions = { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] };
  const claudeVersion = execFileSync(join(dirname(nativeManifestPath), process.platform === 'win32' ? 'claude.exe' : 'claude'), ['--version'], versionOptions).trim();
  assert.equal(claudeVersion, `${sdkManifest.claudeCodeVersion} (Claude Code)`);
  const codexEntry = runtimeRequire.resolve('@openai/codex/bin/codex.js');
  assert.throws(() => createRequire(codexEntry).resolve(`@openai/codex-${foreignPlatform}-x64/package.json`), { code: 'MODULE_NOT_FOUND' });
  const codexVersion = execFileSync(process.execPath, [codexEntry, '--version'], versionOptions).trim();
  assert.equal(codexVersion, `codex-cli ${runtimeManifest.dependencies['@openai/codex']}`);
  // Exercise the actual packaged app-server transport without login or inference.
  const { CodexRpc } = await import(pathToFileURL(join(dirname(require.resolve('@lucidity/runtime')), 'executor/codexRpc.js')).href);
  const rpc = new CodexRpc(undefined, consumer);
  try {
    await rpc.request('initialize', { clientInfo: { name: 'lucidity-package-check', version: manifest.version }, capabilities: { experimentalApi: false } });
    rpc.notify('initialized');
    await rpc.request('account/read', { refreshToken: false });
  } finally {
    rpc.close();
  }
  console.log(`Provider binaries and Codex RPC verified on ${process.platform}/${process.arch}: ${claudeVersion}; ${codexVersion}.`);


  // The read-only status command loads the real daemon and its entire import
  // graph without starting the scheduler, writing config, or invoking an agent.
  const status = spawnSync(process.execPath, [cli, 'status'], { cwd: consumer, encoding: 'utf8', timeout: 10_000 });
  if (process.platform === 'darwin') {
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stderr, /plist:/);
  } else {
    assert.match(status.stderr, /currently support macOS/);
  }

  const mcpRequire = createRequire(require.resolve('@lucidity/mcp-server'));
  assert.match(JSON.parse(readFileSync(join(dirname(mcpRequire.resolve('#lucidity-zod')), 'package.json'), 'utf8')).version, /^3\./);
  const { Client } = await import(pathToFileURL(mcpRequire.resolve('@modelcontextprotocol/sdk/client/index.js')).href);
  const { StdioClientTransport } = await import(pathToFileURL(mcpRequire.resolve('@modelcontextprotocol/sdk/client/stdio.js')).href);
  await verifyClientMcp({ installed, consumer, Client, StdioClientTransport });
  for (const args of [[cli, 'mcp'], [join(installed, 'bin/mcp.js')]]) {
    const client = new Client({ name: 'lucidity-release-check', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args,
      cwd: consumer,
      env: {
        LUCIDITY_API_KEY: 'luc_test_key_not_a_real_credential',
        LUCIDITY_API_URL: 'http://127.0.0.1:1',
        LUCIDITY_NOTES_PATH: consumer,
        LUCIDITY_VAULT_PATH: consumer,
      },
      stderr: 'pipe',
    });
    let stderr = '';
    transport.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });
    const timeout = setTimeout(() => { void client.close(); }, 15_000);
    try {
      await client.connect(transport);
      assert.equal(client.getServerVersion()?.name, 'lucidity');
      assert.equal(client.getServerVersion()?.version, manifest.version);
      const { tools } = await client.listTools();
      for (const name of ['get_task', 'list_tasks', 'get_task_stats', 'write_note', 'read_memory']) {
        assert.ok(tools.some((tool) => tool.name === name), `MCP tool missing: ${name}`);
      }
      const result = await client.callTool({ name: 'write_note', arguments: {
        path: 'release-verification.md', content: 'Release verification uses an isolated vault.', mode: 'overwrite',
      } });
      assert.notEqual(result.isError, true, JSON.stringify(result));
      assert.match(readFileSync(join(consumer, 'release-verification.md'), 'utf8'), /isolated vault/);
      // Private memory now requires a paired recall connection; a vault alone
      // must never fall back to the retired flat-file memory store.
      const memory = await client.callTool({ name: 'remember', arguments: {
        key: 'release-verification', fact: 'Release verification uses an isolated vault.',
      } });
      assert.equal(memory.isError, true);
      assert.match(JSON.stringify(memory), /Private recall is not enabled for this connection/);
      assert.equal(existsSync(join(consumer, 'MEMORY.md')), false);
      console.log(`MCP entry verified: ${args.map((arg) => arg.replace(installed, '<package>')).join(' ')} (${tools.length} tools)`);
    } catch (error) {
      throw new Error(`Packaged MCP verification failed. ${stderr}`, { cause: error });
    } finally {
      clearTimeout(timeout);
      await client.close();
    }
  }
  console.log(`Verified ${manifest.name}@${manifest.version} from ${published ? 'the public npm registry' : 'the local archive'}: clean ${local ? 'local' : 'global'} install, CLI, daemon imports, bundled libraries, assets, and both MCP entry points.`);
} finally {
  if (!workerDirectory) rmSync(consumer, { recursive: true, force: true });
}
// The Windows native terminal can retain a handle after its shell exits.
// All awaited checks have completed; let the parent reclaim native files.
if (workerDirectory) process.exit(0);
