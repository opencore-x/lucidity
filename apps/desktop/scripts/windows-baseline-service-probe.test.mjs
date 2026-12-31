import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { desktopProcessEnv } from '../../../scripts/desktop-release/rehearsal/desktop-process-env.mjs';
import { baselinePreload, compareSchedulerEnvironment, safeProbeTrace } from './windows-baseline-service-probe.mjs';

test('the shared launcher passes only its explicit environment keys', () => {
  const source = { HOME: 'test-home', SystemRoot: 'test-windows', TEMP: 'test-temp', USERDOMAIN: 'test-domain',
    USERNAME: 'test-user', WINDIR: 'test-windows', PSModulePath: 'test-modules', GITHUB_TOKEN: 'fixture' };
  const base = { HOME: 'test-home', SystemRoot: 'test-windows', TEMP: 'test-temp' };
  assert.deepEqual(desktopProcessEnv(source, 'darwin'), base);
  assert.deepEqual(desktopProcessEnv(source, 'win32'), { ...base, USERDOMAIN: 'test-domain' });
  assert.deepEqual(desktopProcessEnv({ HOME: 'test-home' }, 'win32'), { HOME: 'test-home' });
});

const timeout = { ok: false, inspectionTimedOut: true };
const success = { ok: true, inspectionTimedOut: false };

test('the comparison proves a single Windows key and checks both spellings', () => {
  const source = { windir: 'fixture', WINDIR: 'fixture', SystemDrive: 'fixture', GITHUB_TOKEN: 'fixture' };
  const seen = [];
  const result = compareSchedulerEnvironment(source, {}, (label, env) => {
    seen.push(label);
    assert.deepEqual(Object.keys(env), label === 'baseline' ? [] : [label]);
    return label === 'WINDIR' ? success : timeout;
  });
  assert.deepEqual(result, ['WINDIR']);
  assert.deepEqual(seen, ['baseline', 'windir', 'WINDIR']);
});

test('the comparison removes unnecessary OS keys and checks the remaining set', () => {
  const source = { SystemDrive: 'fixture', ProgramData: 'fixture', USERNAME: 'fixture',
    USERDOMAIN: 'fixture', PSModulePath: 'fixture', GITHUB_TOKEN: 'fixture' };
  const scopes = new Set();
  const result = compareSchedulerEnvironment(source, { TEMP: 'fixture' }, (label, env) => {
    assert(!scopes.has(label));
    scopes.add(label);
    assert.equal(env.TEMP, 'fixture');
    assert(!('GITHUB_TOKEN' in env));
    return env.ProgramData && env.USERDOMAIN ? success : timeout;
  });
  assert.deepEqual(result, ['ProgramData', 'USERDOMAIN']);
  assert(scopes.has('ProgramData') && scopes.has('USERDOMAIN'));
  assert(![...scopes].some(label => label.includes('PSModulePath')));
});

test('the comparison rejects missing evidence and allows the unchanged baseline if it passes', () => {
  assert.deepEqual(compareSchedulerEnvironment({}, {}, () => success), []);
  assert.throws(() => compareSchedulerEnvironment({}, {}, () => ({ ok: false })),
    /did not reproduce the scheduler inspection timeout/);
  assert.throws(() => compareSchedulerEnvironment({}, {}, () => timeout),
    /did not restore scheduler inspection/);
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
