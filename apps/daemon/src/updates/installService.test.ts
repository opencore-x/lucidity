import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { registerUpdateService } from './registerService.js';
import { updateServicePlan, type ServiceCommand } from './servicePlan.js';

test('service registration is retryable without starting or replacing an existing service', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'lucidity-service-install-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const plan = updateServicePlan({ platform: 'linux', home, node: '/node/bin/node', supervisorEntry: '/runtime/dist/updateService.js',
    configPath: '/managed/bootstrap.json', logs: '/logs', uid: 501 });
  const calls: ServiceCommand[] = [];
  await registerUpdateService(plan, (command) => { calls.push(command); });
  assert.equal(await readFile(plan.path, 'utf8'), plan.contents);
  assert.deepEqual(calls, plan.register);
  await registerUpdateService(plan, () => {});
  await writeFile(plan.path, 'another installation');
  await assert.rejects(registerUpdateService(plan, () => assert.fail('must not register')), /refusing to overwrite/);
  assert.equal(await readFile(plan.path, 'utf8'), 'another installation');
});

test('conflicting launcher files prevent registration without replacing existing contents', async t => {
  const home = await mkdtemp(join(tmpdir(), 'lucidity-service-support-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const script = join(home, 'launcher.ps1');
  await writeFile(script, 'existing launcher');
  const plan = { path: join(home, 'task.xml'), contents: '<Task/>', supportFiles: [{ path: script, contents: 'new launcher' }],
    register: [{ command: 'schtasks.exe', args: ['/Create'] }], start: { command: 'schtasks.exe', args: ['/Run'] } };
  await assert.rejects(registerUpdateService(plan, () => assert.fail('must not register')), /refusing to overwrite/);
  assert.equal(await readFile(script, 'utf8'), 'existing launcher');
  await assert.rejects(readFile(plan.path), { code: 'ENOENT' });
});

test('Windows task XML uses UTF-16LE with a BOM and retries without corrupting Unicode paths', async t => {
  const home = await mkdtemp(join(tmpdir(), 'lucidity-service-encoding-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const plan = updateServicePlan({ platform: 'win32', home: 'C:\\Users\\परीक्षण', node: 'C:\\node\\node.exe',
    supervisorEntry: 'C:\\runtime\\updateService.js', configPath: 'C:\\managed\\bootstrap.json', logs: 'C:\\logs',
    uid: 0, userSid: 'S-1-5-21-123-456-789-1001', systemRoot: 'C:\\Windows' });
  plan.path = join(home, 'task.xml');
  plan.supportFiles![0]!.path = join(home, 'launcher.ps1');
  await registerUpdateService(plan, () => {});
  const bytes = await readFile(plan.path);
  assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xfe]);
  const decoded = bytes.toString('utf16le');
  assert.match(decoded, /encoding="UTF-16"/);
  assert.match(decoded, /परीक्षण/);
  await registerUpdateService(plan, () => {});
  assert.deepEqual(await readFile(plan.path), bytes);
});
