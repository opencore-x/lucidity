import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { desktopProcessEnv } from '../../../scripts/desktop-release/rehearsal/desktop-process-env.mjs';
import { baselinePreload, schedulerInspectionsCompleted, safeProbeTrace } from './windows-baseline-service-probe.mjs';

test('the shared launcher supplies only the canonical Windows PowerShell system path', () => {
  const SystemRoot = 'D:\\Windows';
  const source = { HOME: 'test-home', SystemRoot, TEMP: 'test-temp', USERDOMAIN: 'test-domain',
    USERNAME: 'test-user', WINDIR: 'test-windows', PSModulePath: 'D:\\workspace\\modules;D:\\user\\modules',
    GITHUB_TOKEN: 'fixture' };
  const base = { HOME: 'test-home', SystemRoot, TEMP: 'test-temp' };
  assert.deepEqual(desktopProcessEnv(source, 'darwin'), base);
  const PSModulePath = 'D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules';
  const resolved = PSModulePath.toLowerCase();
  assert.deepEqual(desktopProcessEnv(source, 'win32', path => {
    assert.equal(path, PSModulePath);
    return resolved;
  }), { ...base, PSModulePath: resolved });
});

test('the shared launcher rejects ambiguous SystemRoot and redirected modules', () => {
  for (const SystemRoot of [undefined, 'C:Windows', '\\Windows', '\\\\host\\Windows',
    'C:\\Windows;D:\\workspace', 'C:\\Windows\\..\\workspace', 'C:\\%Windows%']) {
    assert.throws(() => desktopProcessEnv({ SystemRoot }, 'win32', () => assert.fail('Unexpected path lookup')),
      /Expected a canonical Windows SystemRoot/);
  }
  const env = { SystemRoot: 'C:\\Windows' };
  assert.throws(() => desktopProcessEnv(env, 'win32', () => 'C:\\workspace\\modules'),
    /resolved outside their expected path/);
  assert.throws(() => desktopProcessEnv(env, 'win32', () => { throw Error('private path'); }),
    error => error.message === 'Windows PowerShell system modules are unavailable');
});

test('the scheduler probe requires each expected inspection to succeed within the native command deadline', () => {
  const inspect = (...phase) => phase.map(result => 'baseline-trace scheduler-inspect ' + result);
  assert(schedulerInspectionsCompleted(inspect('start 0', 'ok 11057', 'start 0', 'ok 11202',
    'start 0', 'ok 11111', 'start 0', 'ok 11500'), 4));
  assert(schedulerInspectionsCompleted(inspect('start 0', 'ok 14999')));
  assert(!schedulerInspectionsCompleted(inspect('start 0', 'ok 293'), 4));
  assert(!schedulerInspectionsCompleted(inspect('start 0', 'ok 15001')));
  assert(!schedulerInspectionsCompleted(inspect('start 0', 'timeout 15037')));
  assert(!schedulerInspectionsCompleted(inspect('start 0', 'ok 293', 'start 0')));
  assert(!schedulerInspectionsCompleted(inspect('start 0', 'start 0', 'ok 293', 'ok 312'), 2));
});

test('the probe preload blocks native task launch and permits only the public catalog read', () => {
  const stub = `globalThis.fetch = async () => new Response('catalog-fixture');`;
  const program = `
    import assert from 'node:assert/strict';
    import { execFileSync } from 'node:child_process';
    assert.throws(() => execFileSync('C:/fixture-nonexistent/schtasks.exe', ['/Run']),
      /Baseline probe stopped before the Windows task launch/);
    const feed = 'https://api.lucidity.my/computer-releases/catalogs/internal.json';
    const options = { credentials: 'omit', redirect: 'error' };
    assert.equal(await (await fetch(feed, options)).text(), 'catalog-fixture');
    for (const [url, request] of [[feed, { ...options, method: 'POST' }],
      [feed, { ...options, headers: { Authorization: 'fixture' } }],
      ['https://api.lucidity.my/api/users/me', options]]) {
      assert.throws(() => fetch(url, request), /Baseline probe blocked an unexpected network request/);
    }`;
  const result = spawnSync(process.execPath, ['--import', `data:text/javascript;base64,${Buffer.from(stub).toString('base64')}`,
    '--import', baselinePreload(), '--input-type=module', '-e', program], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(result.status, 0);
  assert.deepEqual(safeProbeTrace(result.stderr).map(line => line.split(' ').slice(1, 3)),
    [['scheduler-launch', 'start'], ['scheduler-launch', 'blocked'], ['catalog-get', 'start'], ['catalog-get', 'ok']]);
});

test('the async scheduler trace preserves native promises and emits fixed outcomes', () => {
  const stub = `
    import cp from 'node:child_process';
    import { promisify } from 'node:util';
    cp.execFile = () => { throw Error('Expected the native promisified path'); };
    cp.execFile[promisify.custom] = (command, args, options) => {
      const payload = Buffer.from(args[1], 'base64').toString('utf16le');
      const result = payload.includes('fixture-timeout') ? Promise.reject(Object.assign(Error('raw error'), { killed: true }))
        : payload.includes('fixture-spawn') ? Promise.reject(Object.assign(Error('raw error'), { code: 'ENOENT' }))
        : payload.includes('fixture-exit') ? Promise.reject(Object.assign(Error('raw error'), { code: 1 }))
        : Promise.resolve({ stdout: 'fixture-output', stderr: 'fixture-private' });
      result.child = 'fixture-child';
      return result;
    };`;
  const program = `
    import assert from 'node:assert/strict';
    import { execFile } from 'node:child_process';
    import { promisify } from 'node:util';
    const run = (mode) => promisify(execFile)('powershell.exe', ['-EncodedCommand',
      Buffer.from("New-Object 'Schedule.Service' " + mode, 'utf16le').toString('base64')], { timeout: 1 });
    const result = run('fixture-ok');
    assert.equal(result.child, 'fixture-child');
    assert.deepEqual(await result, { stdout: 'fixture-output', stderr: 'fixture-private' });
    for (const mode of ['fixture-timeout', 'fixture-spawn', 'fixture-exit']) await assert.rejects(run(mode));`;
  const result = spawnSync(process.execPath, ['--import', `data:text/javascript;base64,${Buffer.from(stub).toString('base64')}`,
    '--import', baselinePreload(), '--input-type=module', '-e', program], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(result.status, 0);
  assert.deepEqual(safeProbeTrace(result.stderr).map(line => line.split(' ')[2]),
    ['start', 'ok', 'start', 'timeout', 'start', 'spawn-failed', 'start', 'other-exit']);
  assert.equal(safeProbeTrace('baseline-trace scheduler-inspect raw-secret 12').length, 0);
});
