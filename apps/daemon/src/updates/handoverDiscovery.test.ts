import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, fork } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { chmod, readFile, writeFile, stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { privateControlFixture as fixture } from './__fixtures__/privateControlDirectory.js';
import { preparePrivateControlDirectory } from './privateControlPath.js';
import { publishHandoverControl, readHandoverControl } from './handoverDiscovery.js';
import { requestHandoverControl } from './handoverControl.js';

const nativeTest = ['darwin', 'win32'].includes(process.platform) ? test : test.skip;
const service = { async prepareHandover() {}, async cancelHandover() {} };
const stale = () => ({ protocol: 1, instance: randomUUID(), key: 'a'.repeat(64), port: 1 });

nativeTest('private discovery authenticates requests, serializes publishers and closes without cancellation', async t => {
  const f = await fixture(t); let cancelled = false;
  const publisher = await publishHandoverControl(f.directory, { ...service, async cancelHandover() { cancelled = true; } });
  try {
    assert.deepEqual(Object.keys(publisher), ['close']);
    const descriptor = await readHandoverControl(f.directory);
    assert.equal((await requestHandoverControl(descriptor, 'prepare', randomUUID())).state, 'prepared');
    await assert.rejects(publishHandoverControl(f.directory, service), /already running/);
    assert.equal((await readHandoverControl(f.directory)).instance, descriptor.instance);
    assert.equal((await readdir(f.directory)).some(name => name.endsWith('.tmp')), false);
  } finally { await publisher.close(); await publisher.close(); }
  assert.equal(cancelled, false);
  await assert.rejects(readHandoverControl(f.directory), { code: 'ENOENT' });
  assert.ok((await stat(join(f.directory, 'daemon-owner.sqlite'))).isFile());
  const replacement = await publishHandoverControl(f.directory, service);
  await replacement.close();
});

nativeTest('discovery refuses absent, malformed, oversized and extended descriptors without leaking their contents', async t => {
  const f = await fixture(t);
  await assert.rejects(readHandoverControl(f.directory), { code: 'ENOENT' });
  await assert.rejects(stat(f.directory), { code: 'ENOENT' }); // read-only discovery
  await preparePrivateControlDirectory(f.directory);
  const path = join(f.directory, 'descriptor.json');
  for (const content of ['private-test-secret{', 'x'.repeat(2049), JSON.stringify({ ...stale(), shell: 'private-test-secret' }),
    JSON.stringify({ ...stale(), port: 65536 }), JSON.stringify({ ...stale(), key: 'private-test-secret' })]) {
    await writeFile(path, content, { mode: 0o600 });
    await assert.rejects(readHandoverControl(f.directory), error => {
      assert.equal(String(error).includes('private-test-secret'), false); return true;
    });
    assert.equal(await readFile(path, 'utf8'), content);
  }
});

nativeTest('a private stale descriptor is atomically replaced and old credentials cannot control the new server', async t => {
  const f = await fixture(t), previous = stale();
  await preparePrivateControlDirectory(f.directory);
  const path = join(f.directory, 'descriptor.json');
  await writeFile(path, JSON.stringify(previous), { mode: 0o600 });
  const publisher = await publishHandoverControl(f.directory, service);
  try {
    const current = await readHandoverControl(f.directory);
    assert.notEqual(current.instance, previous.instance);
    assert.notEqual(current.key, previous.key);
    await assert.rejects(requestHandoverControl({ ...current, key: previous.key, instance: previous.instance }, 'prepare', randomUUID()));
    assert.equal((await requestHandoverControl(current, 'prepare', randomUUID())).state, 'prepared');
  } finally { await publisher.close(); }
});

nativeTest('unsafe descriptor and lease paths block publication without repairing permissions or contents', async t => {
  for (const name of ['descriptor.json', 'daemon-owner.sqlite', 'daemon-owner.sqlite-journal']) {
    const f = await fixture(t);
    await preparePrivateControlDirectory(f.directory);
    const path = join(f.directory, name), contents = 'existing-unsafe-file';
    await writeFile(path, contents, { mode: 0o600 });
    if (process.platform === 'win32') await promisify(execFile)('icacls.exe', [path, '/grant', '*S-1-1-0:(R)'], { windowsHide: true });
    else await chmod(path, 0o644);
    await assert.rejects(publishHandoverControl(f.directory, service));
    assert.equal(await readFile(path, 'utf8'), contents);
    assert.equal((await readdir(f.directory)).some(entry => entry.endsWith('.tmp')), false);
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o644);
  }
});

nativeTest('closing a publisher preserves a different descriptor and never cancels pending work', async t => {
  const f = await fixture(t); let cancelled = false, finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const publisher = await publishHandoverControl(f.directory, {
    prepareHandover: () => pending, async cancelHandover() { cancelled = true; },
  });
  try {
    const descriptor = await readHandoverControl(f.directory);
    assert.equal((await requestHandoverControl(descriptor, 'prepare', randomUUID())).state, 'pending');
    const changed = JSON.stringify(stale()), path = join(f.directory, 'descriptor.json');
    await writeFile(path, changed);
    await publisher.close();
    assert.equal(cancelled, false);
    assert.equal(await readFile(path, 'utf8'), changed);
  } finally { finish(); await publisher.close(); }
});

nativeTest('publisher process death releases ownership while stale discovery never proves preparation', { timeout: 60_000 }, async t => {
  const f = await fixture(t);
  const child = fork(new URL('./__fixtures__/handoverPublisher.ts', import.meta.url), [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  child.stderr?.resume();
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  const ready = once(child, 'message', { signal: AbortSignal.timeout(20_000) });
  child.send({ directory: f.directory });
  assert.deepEqual((await ready)[0], { ready: true });
  const previous = await readHandoverControl(f.directory);
  const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
  assert.equal((await readHandoverControl(f.directory)).instance, previous.instance);
  await assert.rejects(requestHandoverControl(previous, 'prepare', randomUUID(), 1000));
  const replacement = await publishHandoverControl(f.directory, service);
  try {
    const current = await readHandoverControl(f.directory);
    assert.notEqual(current.instance, previous.instance);
    assert.equal((await requestHandoverControl(current, 'prepare', randomUUID())).state, 'prepared');
  } finally { await replacement.close(); }
});
