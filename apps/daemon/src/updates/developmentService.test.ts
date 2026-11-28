import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withInstallationStore, writeMetadata } from './installationStore.js';
import { developmentService } from './developmentService.js';
const options = { skip: process.platform !== 'darwin' };
async function fixture(run: (f: { service: ReturnType<typeof developmentService>; plist: string; old: string; candidate: string;
  nonce: string; status: { pid: number; entry: string; accepting: boolean; active: number; owned: boolean; ready: boolean; unsupported: boolean; inspectionError?: Error }; switches: string[] }) => Promise<void>) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-launchd-refresh-')));
  try {
    await mkdir(join(home, '.lucidity')); await mkdir(join(home, 'Library/LaunchAgents'), { recursive: true });
    await writeFile(join(home, '.lucidity/config.json'), JSON.stringify({ chatPort: 4849 }));
    await writeFile(join(home, '.lucidity/chat-token'), 'private-token');
    await withInstallationStore(join(home, '.lucidity/installations'), 'development', async store => {
      const old = '0.9.6-dev-1111111111111111', candidate = '0.9.6-dev-2222222222222222', nonce = randomUUID();
      for (const name of [old, candidate]) {
        const pkg = join(store.slot(name), store.packageRelative());
        await mkdir(join(pkg, 'dist/updates'), { recursive: true }); await mkdir(join(pkg, 'bin'));
        await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@opencorelabs/lucidity', version: '0.9.6' }));
        for (const file of ['dist/index.js', 'bin/lucidity.js', 'dist/updates/developmentAdmission.js']) await writeFile(join(pkg, file), 'fixture');
      }
      const entry = (slot: string) => join(store.slot(slot), store.packageRelative(), 'dist/index.js');
      const plist = join(home, 'Library/LaunchAgents/my.lucidity.daemon.plist');
      await writeMetadata(plist, { Label: 'my.lucidity.daemon', ProgramArguments: [process.execPath, entry(old)],
        EnvironmentVariables: { CUSTOM: 'preserve' }, WorkingDirectory: home, StandardOutPath: '/custom/log' });
      await writeMetadata(join(store.metadata, 'development.json'), { schema: 1, active: old,
        pending: { candidate, previous: old, nonce, phase: 'verifying' } });
      const status = { pid: 123, entry: entry(old), accepting: true, active: 0, owned: false, ready: true, unsupported: false,
        inspectionError: undefined as Error | undefined };
      const switches: string[] = [];
      const service = developmentService(store, { home,
        execute: async (cmd, args) => {
          if (cmd.includes('plutil')) return args[1] === 'json' ? await readFile(plist, 'utf8') : '';
          if (cmd.includes('launchctl')) {
            if (status.inspectionError) throw status.inspectionError;
            return `pid = ${status.pid}`;
          }
          if (cmd.includes('ps')) return `${process.execPath} ${status.entry}`;
          if (cmd.includes('lsof')) return String(status.pid);
          throw new Error('Unexpected command');
        },
        fetch: (async (url, init) => {
          if (String(url).endsWith('/health')) return Response.json({ ok: true });
          assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer private-token');
          if (status.unsupported) return new Response('', { status: 404 });
          const body = JSON.parse(String(init?.body)); assert.equal(body.nonce, nonce);
          if (body.action === 'acquire') { status.owned = true; status.accepting = false; }
          if (body.action === 'release') { status.owned = false; status.accepting = true; }
          return Response.json({ protocol: 1, ...status });
        }) as typeof fetch,
        reload: (_, beforeStart) => {
          beforeStart?.(); const next = JSON.parse(readFileSync(plist, 'utf8'));
          switches.push(next.ProgramArguments[1]); status.entry = next.ProgramArguments[1]; status.pid++;
          status.owned = true; status.accepting = false;
        },
      });
      await run({ service, plist, old, candidate, nonce, status, switches });
    });
  } finally { await rm(home, { recursive: true, force: true }); }
}
test('development transport drains and verifies the selected process while preserving service settings', options, () => fixture(async f => {
  assert.equal((await f.service.inspect()).healthy, true);
  await f.service.quiesce(f.nonce); await f.service.activate(f.candidate, f.nonce); await f.service.verify(f.candidate, f.nonce);
  const value = JSON.parse(await readFile(f.plist, 'utf8'));
  assert.equal(value.EnvironmentVariables.CUSTOM, 'preserve'); assert.equal(value.StandardOutPath, '/custom/log');
  assert.equal(value.EnvironmentVariables.LUCIDITY_DEVELOPMENT_SLOT, f.candidate);
  assert.equal(f.switches.length, 1); await f.service.resume(f.nonce); assert.equal(f.status.accepting, true);
}));
test('legacy transport refusal leaves service definition and process untouched', options, () => fixture(async f => {
  f.status.unsupported = true; const before = await readFile(f.plist);
  await assert.rejects(f.service.quiesce(f.nonce), /legacy daemon/);
  assert.deepEqual(await readFile(f.plist), before); assert.deepEqual(f.switches, []); assert.equal(f.status.pid, 123);
}));

test('development refresh cannot treat an inspection error as an unloaded service', options, () => fixture(async f => {
  const before = await readFile(f.plist);
  f.status.inspectionError = Object.assign(Error('launchd inspection failed'), { code: 5,
    stderr: `Could not find service "my.lucidity.daemon" in domain for user gui: ${process.getuid!()}` });
  await assert.rejects(f.service.inspect(), e => e === f.status.inspectionError);
  await assert.rejects(f.service.activate(f.candidate, f.nonce), e => e === f.status.inspectionError);
  assert.deepEqual(await readFile(f.plist), before);
  assert.deepEqual(f.switches, []);
  f.status.inspectionError = Object.assign(f.status.inspectionError, { code: 113 });
  assert.deepEqual(await f.service.inspect(), { slot: f.old, loaded: false, healthy: false });
}));
