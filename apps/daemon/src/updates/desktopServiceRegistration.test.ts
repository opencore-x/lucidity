import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { desktopServiceRegistration } from './desktopServiceRegistration.js';
import { updateServicePlan } from './servicePlan.js';

async function fixture(t: test.TestContext, platform: string) {
  const home = await mkdtemp(join(tmpdir(), 'lucidity-service-registration-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const args = ['/node', '/runtime/dist/updateService.js', '/config/bootstrap.json'];
  const plan = platform === 'win32' ? updateServicePlan({
    platform, home: 'C:\\Users\\fixture', node: 'C:\\node.exe', supervisorEntry: 'C:\\runtime\\updateService.js',
    configPath: 'C:\\managed\\bootstrap.json', logs: 'C:\\logs', uid: 0, systemRoot: 'C:\\Windows',
    userSid: 'S-1-5-21-123-456-789-1001',
  }) : updateServicePlan({ home, platform, logs: '/logs', node: args[0]!, supervisorEntry: args[1]!,
    configPath: args[2]!, uid: 501 });
  if (platform === 'win32') {
    plan.path = join(home, 'updater.xml');
    for (const file of plan.supportFiles ?? []) {
      file.path = join(home, 'launcher.ps1');
      await writeFile(file.path, file.contents, file.encoding ?? 'utf8');
    }
  }
  await mkdir(dirname(plan.path), { recursive: true });
  await writeFile(plan.path, plan.contents, plan.encoding ?? 'utf8');
  return { home, uid: 501, platform, plan, args };
}

test('macOS starts an unloaded saved definition and accepts the exact loaded job', async t => {
  const options = await fixture(t, 'darwin');
  let loaded = false, foreign = false, pid = 0;
  const inspect = () => desktopServiceRegistration({ ...options, run: async (_command, args) => {
    if (args[1]?.endsWith('/my.lucidity.updater') && loaded)
      return `path = ${options.plan.path}
        arguments = {
          ${options.args.join('\n          ')}${foreign ? '\n/other' : ''}
        }
        pid = ${pid}`;
    throw Object.assign(Error('Fixture absent'), { code: 113,
      stderr: `Could not find service "${args[1]?.split('/').pop()}" in domain for user gui: 501` });
  } });
  assert.deepEqual(await inspect(), { registered: false, start: [options.plan.start] });
  loaded = true;
  assert.deepEqual((await inspect()).start[0]?.args, ['kickstart', 'gui/501/my.lucidity.updater']);
  pid = 123;
  assert.deepEqual(await inspect(), { registered: true, start: [] });
  foreign = true;
  await assert.rejects(inspect, /does not match/);
});

test('Linux starts an owned inactive unit and refuses overrides or a competing standalone unit', async t => {
  const options = await fixture(t, 'linux');
  let active = false, dropIn = false, standalone = false;
  const inspect = () => desktopServiceRegistration({ ...options, run: async (_command, args) => {
    const unit = args[2];
    if (unit === 'lucidity-daemon.service') return [`Id=${unit}`, standalone ? 'LoadState=loaded' : 'LoadState=not-found',
      'ActiveState=inactive', 'SubState=dead'].join('\n');
    return [`Id=${unit}`, 'LoadState=loaded', `FragmentPath=${options.plan.path}`,
      `DropInPaths=${dropIn ? '/etc/override' : ''}`, 'NeedDaemonReload=no', 'UnitFileState=enabled',
      `ActiveState=${active ? 'active' : 'inactive'}`].join('\n');
  } });
  assert.deepEqual(await inspect(), { registered: true, start: [options.plan.start] });
  active = true;
  assert.deepEqual(await inspect(), { registered: true, start: [] });
  dropIn = true;
  await assert.rejects(inspect, /does not match/);
  standalone = true;
  await assert.rejects(inspect, /confirm the Linux updater is absent/);
});

test('Windows repairs an owned Ready task and fails closed for an orphan or conflicting task', async t => {
  const options = await fixture(t, 'win32');
  const taskName = 'Lucidity-Updater-S-1-5-21-123-456-789-1001';
  const state = { registered: true, running: false, matches: true, enabled: false };
  const inspect = () => desktopServiceRegistration({ ...options, taskName,
    powershell: 'fixture', run: async (_command, args) => {
      const script = Buffer.from(args.at(-1)!, 'base64').toString('utf16le');
      assert.match(script, /GetRunningTasks/);
      assert.match(script, /\$expected = \$scheduler.NewTask\(0\)/);
      assert.ok(script.includes('(Normalize $actual) -ceq (Normalize $expected)'));
      assert.doesNotMatch(script, /RegisterTask|DeleteTask/);
      return JSON.stringify(state);
    } });
  assert.deepEqual((await inspect()).start.map(command => command.args[0]), ['/Change', '/Run']);
  state.enabled = state.running = true;
  assert.deepEqual(await inspect(), { registered: true, start: [] });
  state.registered = false;
  await assert.rejects(inspect, /does not match/);
  state.running = false;
  assert.deepEqual(await inspect(), { registered: false, start: [options.plan.start] });
  state.registered = true; state.matches = false;
  await assert.rejects(inspect, /does not match/);
});
