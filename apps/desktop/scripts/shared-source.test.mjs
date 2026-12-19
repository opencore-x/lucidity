import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { normalizePath, resolveConfig } from 'vite';
import { mainBuildOptions } from './main-build-options.mjs';

const desktop = fileURLToPath(new URL('..', import.meta.url));
const shared = resolve(desktop, '../../packages/shared');
const manifest = JSON.parse(await readFile(join(shared, 'package.json'), 'utf8'));
const sources = Object.entries(manifest.exports).map(([subpath, entry]) => [
  subpath.replace(/^\./, manifest.name),
  resolve(shared, entry.default.replace('./dist/', './src/').replace(/\.js$/, '.ts')),
]);

test('desktop compilers use shared sources even with a stale installed package', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'desktop-shared-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stale = join(dir, 'node_modules', manifest.name);
  await mkdir(join(stale, 'dist'), { recursive: true });
  await writeFile(join(stale, 'package.json'), JSON.stringify({ name: manifest.name, exports: {
    '.': './dist/index.js', './*': './dist/index.js',
  } }));
  await writeFile(join(stale, 'dist/index.js'), 'throw Error("stale shared package")');
  const entry = join(dir, 'probe.ts');
  await writeFile(entry, [
    ...sources.map(([name]) => `import '${name}';`),
    "export { computerAvailability } from '@lucidity/shared';",
    "export { RoomClient } from '@lucidity/shared/room-client';",
  ].join('\n'));

  for (const command of ['serve', 'build']) {
    const config = await resolveConfig({ configFile: join(desktop, 'vite.config.ts'), logLevel: 'silent' }, command);
    const resolveId = config.createResolver();
    for (const [name, source] of sources)
      assert.equal(await resolveId(name, entry), normalizePath(source), `${command}: ${name}`);
  }

  // dev.mjs and build-main.mjs use the same options. Keep the real desktop output untouched.
  const bundle = await build({ ...mainBuildOptions(), entryPoints: [entry], outdir: dir, metafile: true });
  const inputs = Object.keys(bundle.metafile.inputs).map(path => resolve(desktop, path));
  for (const [name, source] of sources) assert.ok(inputs.includes(source), name);
  assert.ok(!inputs.some(path => path.startsWith(join(shared, 'dist')) || path.startsWith(stale)));

  const { RoomClient, computerAvailability } = createRequire(import.meta.url)(join(dir, 'probe.cjs'));
  const sent = [];
  const socket = { readyState: 1, close() {}, send(data) { sent.push(JSON.parse(data)); } };
  let handshake, presence;
  const client = new RoomClient({ url: 'ws://fixture.invalid', deviceId: 'desktop', requestTimeoutMs: 1000,
    socket(url) { handshake = new URL(url); return socket; } });
  t.after(() => client.close());
  client.subscribe(event => { if (event.type === 'connection') presence = event.presence; });
  client.start();
  assert.equal(handshake.searchParams.get('features'), 'expanded');
  socket.onopen();
  const health = { auth: 'authenticated', allowance: 'available' };
  socket.onmessage({ data: JSON.stringify({ type: 'presence', daemonConnected: true, readOnly: true, runtime: {
    protocol: 1, permissions: ['coding'], defaults: { chat: 'claude', code: 'codex' },
    providers: { claude: health, codex: health },
    features: [...Array.from({ length: 100 }, (_, i) => 'future-' + i), 'usage', 'account-usage'],
  } }) });
  for (const feature of ['usage', 'account-usage'])
    assert.equal(computerAvailability(presence, 'online', feature).canSend, true, feature);
  const requestId = '019c1234-5678-789a-8bcd-123456789012';
  const response = client.request({ id: requestId, kind: 'account-usage', query: { repoId: 'fixture', provider: 'codex' } });
  const key = { provider: 'codex', id: 'current' };
  const result = { active: { ...key, label: 'Personal', isDefault: true }, required: false, others: [],
    reading: { ...key, state: 'available', data: { provider: 'codex', status: 'available', sampledAt: new Date().toISOString(),
      windows: [{ id: 'weekly', label: 'Weekly', windowMinutes: 10080, resetsAt: null, usedPercent: 37 }] } } };
  socket.onmessage({ data: JSON.stringify({ kind: 'account-usage', requestId, result }) });
  assert.deepEqual((await response).result, result);
  assert.equal(sent.at(-1).kind, 'account-usage');
});
