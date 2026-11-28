import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { linuxBootstrapService } from './linuxBootstrapService.js';

async function fixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'lucidity-linux-bootstrap-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const directory = join(home, 'managed');
  await mkdir(join(home, '.config/systemd/user'), { recursive: true });
  await mkdir(directory);
  return { home, directory, logs: join(home, 'logs'), daemonDirectory: join(home, 'daemon') };
}
const absent = async (_command: string, args: string[]) => ({ stdout: `Id=${args[2]}\nLoadState=not-found\nActiveState=inactive\nSubState=dead\n` });

test('Linux bootstrap migrates only a detached definition and inspects both unit identities', async t => {
  const options = await fixture(t), seen: string[] = [];
  const adapter = linuxBootstrapService(options, async (command, args) => {
    assert.equal(command, '/usr/bin/systemctl'); seen.push(args[2]!); return absent(command, args);
  });
  assert.equal(adapter.servicePath, join(options.directory, 'linux-updater.service'));
  await adapter.assertUnloaded();
  assert.deepEqual(seen, ['lucidity-updater.service', 'lucidity-daemon.service']);
  assert.match(adapter.definition('/node', '/supervisor', '/config'), /ExecStart="\/node" "\/supervisor" "\/config"/);
});

test('Linux migration rejects definitions that could be reloaded, including dangling links', async t => {
  const options = await fixture(t);
  const adapter = linuxBootstrapService(options, absent);
  for (const name of ['lucidity-updater.service', 'lucidity-daemon.service']) {
    const file = join(options.home, '.config/systemd/user', name);
    await writeFile(file, 'existing definition');
    await assert.rejects(adapter.assertUnloaded(), /Detach/);
    await rm(file);
    if (process.platform !== 'win32') {
      await symlink('/nonexistent-lucidity-unit', file);
      await assert.rejects(adapter.assertUnloaded(), /Detach/);
      await rm(file);
    }
  }
});

test('Linux migration rejects either loaded unit and does not hide bus or permission errors', async t => {
  const options = await fixture(t);
  for (const loaded of ['lucidity-updater.service', 'lucidity-daemon.service']) {
    const adapter = linuxBootstrapService(options, async (command, args) => {
      const result = await absent(command, args);
      return { stdout: args[2] === loaded ? result.stdout.replace('not-found', 'loaded') : result.stdout };
    });
    await assert.rejects(adapter.assertUnloaded(), /confirm.*absent/);
  }
  const failure = Error('user bus unavailable');
  await assert.rejects(linuxBootstrapService(options, async () => { throw failure; }).assertUnloaded(), e => e === failure);
});
