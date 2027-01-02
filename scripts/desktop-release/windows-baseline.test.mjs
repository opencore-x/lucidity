import assert from 'node:assert/strict';
import test from 'node:test';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { archiveUrl } from '../daemon-archives/plan.mjs';
import { archivesDigest } from '../daemon-archives/verify.mjs';
import { repository } from '../prerelease/verify.mjs';
import { installWindows, verifyWindowsProductVersion } from './install-windows.mjs';
import { baselineHost, baselineInstallerEnv, checkBaselineRuntime } from './windows-baseline-host.mjs';
import { baselineArtifactName, baselineInstaller, baselineReleaseId, baselineWorkflow, verifyBaselineBuild, verifyBaselineInstaller,
  verifyBaselineReceipt } from './windows-baseline-receipt.mjs';
import { requireUpgradeVersions, verifyHistoricalCheckout, windowsBaseline } from './windows-baseline-source.mjs';

const hash = character => character.repeat(64);
const source = { commit: 'a'.repeat(40), tree: 'b'.repeat(40) };
const workflow = { source, prereleaseRunId: 99, run: { runId: 21, attempt: 1, repositoryId: 71 }, buildJobId: 11 };
const exe = Buffer.from('fixture');
const installer = { name: baselineInstaller, size: exe.length, sha256: createHash('sha256').update(exe).digest('hex'),
  sha512: createHash('sha512').update(exe).digest('base64') };
const seal = { manifestSha256: hash('c'), archiveSha256: hash('d') };
const integrity = `sha512-${installer.sha512}`;
const version = windowsBaseline.daemonVersion;
const release = { version, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
  integrity, bytes: 8, platforms: ['win32-x64'], updateProtocol: 1, stateEpoch: 1, nodeMinimum: '22.13.0',
  runtimeArchives: { 'win32-x64': {
    archiveUrl: archiveUrl(version, 'win32-x64'), integrity, bytes: exe.length,
  } } };
const build = { schema: 1, workflow, baseline: windowsBaseline, releaseId: baselineReleaseId(seal),
  release, seal, installer, catalogKeysSha256: hash('e') };
const artifact = { id: 47, name: 'desktop-windows-baseline-21-1', digest: `sha256:${hash('f')}`, size: 100 };
const installed = { version: windowsBaseline.version, seal, release, signedOut: true };

test('the pre-NSIS baseline check rejects an occupied URL unless the public bytes match', async () => {
  const yaml = await readFile(new URL('../../.github/workflows/desktop-windows-baseline.yml', import.meta.url), 'utf8');
  const prepare = yaml.indexOf('- name: Prepare and seal the Windows-only runtime');
  const check = yaml.indexOf('- name: Check the packed Windows baseline runtime');
  const packageInstaller = yaml.indexOf('- name: Package the historical Windows Tester installer');
  assert(prepare >= 0 && prepare < check && check < packageInstaller, 'Check the runtime before packaging');
  const step = yaml.slice(check, packageInstaller);
  assert.match(step, /node scripts\/desktop-release\/windows-baseline-host\.mjs .*prepared\.json/);
  assert.doesNotMatch(step, /^\s+(?:if|continue-on-error):/m);
  assert(yaml.includes(`HISTORICAL_SHA: ${windowsBaseline.commit}`));
  for (const name of [baselineInstaller, `lucidity-${version}-source.tgz`, `lucidity-${version}-win32-x64.tgz`])
    assert(yaml.includes(`/assets/${name}`));
  const digest = archivesDigest(release.runtimeArchives);
  const requests = [];
  const probe = (status, bytes = exe) => async (url, options) => {
    assert.equal(url, release.runtimeArchives['win32-x64'].archiveUrl);
    requests.push(options.method ?? 'GET');
    return options.method === 'HEAD' ? new Response(null, { status }) : new Response(bytes);
  };
  assert.deepEqual(await checkBaselineRuntime(workflow, release, probe(404)), { digest, evidence: 'public URL unclaimed' });
  assert.deepEqual(requests.splice(0), ['HEAD']);
  assert.deepEqual(await checkBaselineRuntime(workflow, release, probe(200)), { digest, evidence: 'already published with matching bytes' });
  assert.deepEqual(requests.splice(0), ['HEAD', 'GET']);
  await assert.rejects(checkBaselineRuntime(workflow, release, probe(200, Buffer.alloc(exe.length))), /SHA-512 differs/);
  assert.deepEqual(requests.splice(0), ['HEAD', 'GET']);
  for (const status of [301, 403, 500]) {
    await assert.rejects(checkBaselineRuntime(workflow, release, probe(status)), /Could not establish/);
    assert.deepEqual(requests.splice(0), ['HEAD']);
  }
  assert.deepEqual(await checkBaselineRuntime({ ...workflow, rehearsal: { head: source.commit } }, release,
    () => assert.fail('Rehearsal must not consult the public archive')), { digest, evidence: 'rehearsal only' });
});

test('installed version check uses bounded direct file metadata without PowerShell module discovery', () => {
  const binary = "D:\\O'Brien\\Tester.exe";
  const check = actual => verifyWindowsProductVersion(binary, '0.7.2', { SystemRoot: 'C:\\Windows' }, (ps, args, options) => {
    assert.equal(ps, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    assert.match(args.at(-1), /FileVersionInfo.*GetVersionInfo/);
    assert.doesNotMatch(args.at(-1), /Get-Item|O'Brien/);
    assert.equal(options.env.LUCIDITY_TEST_BINARY, binary);
    assert.equal(options.stdio[0], 'ignore');
    assert.equal(options.timeout, 30_000);
    return actual;
  });
  check('0.7.2');
  check('0.7.2.0\r\n');
  for (const value of ['', '0.7.1', '0.7.2.2']) assert.throws(() => check(value), /version differs/);
});

test('silent NSIS requires a successful exit within three minutes even with installed files present', {
  skip: process.platform !== 'win32' || process.arch !== 'x64',
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nsis-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const destination = join(directory, 'app');
  const executable = 'Tester.exe';
  const setup = join(destination, 'resources', 'daemon-setup');
  await mkdir(setup, { recursive: true });
  await writeFile(join(destination, executable), exe);
  await writeFile(join(setup, 'manifest.json'), '{}');
  await writeFile(join(setup, 'runtime.tgz'), exe);
  const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Windows',
    RUNNER_TEMP: tmpdir(), GH_TOKEN: 'fixture', GITHUB_TOKEN: 'fixture' };
  const run = t.mock.method(childProcess, 'execFileSync', () => {});
  for (const name of [baselineInstaller, 'Lucidity-Build-0.8.1-windows-x64.exe']) {
    const file = join(directory, name);
    await writeFile(file, exe);
    const phases = [];
    const input = { directory, destination, executable, installer: { ...installer, name }, env, report: phase => phases.push(phase) };
    run.mock.resetCalls();
    assert.equal(await installWindows(input), join(destination, executable));
    const [command, args, options] = run.mock.calls[0].arguments;
    assert.equal(command, file);
    assert.deepEqual(args, ['/S', `/D=${destination}`]);
    assert.equal(options.timeout, 180_000);
    assert(!('GH_TOKEN' in options.env || 'GITHUB_TOKEN' in options.env));
    assert.equal(phases[0], 'silent-install-start limit-ms=180000');
    for (const failure of [{ code: 'ETIMEDOUT' }, { status: 1 }]) {
      phases.length = 0;
      run.mock.resetCalls();
      run.mock.mockImplementationOnce(() => { throw Object.assign(Error('installer failed'), failure); });
      await assert.rejects(installWindows(input), /did not complete/);
      assert.equal(run.mock.callCount(), 1);
      assert.equal(phases.length, 2);
      assert.match(phases[1], failure.code === 'ETIMEDOUT'
        ? /^silent-install-timeout .*expected-exe=present setup-manifest=present setup-archive=present$/
        : /^silent-install-failed .*expected-exe=present$/);
    }
    await writeFile(file, Buffer.alloc(exe.length));
    await assert.rejects(installWindows(input), /checksum differs/);
    assert.equal(run.mock.callCount(), 1);
  }
});

test('Windows fixture installation gets OS directories without inheriting tokens or module paths', () => {
  const env = baselineInstallerEnv({ SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', ProgramData: 'C:\\ProgramData',
    GH_TOKEN: 'fixture', GITHUB_TOKEN: 'fixture', PSModulePath: 'fixture', NODE_OPTIONS: 'fixture' });
  assert.equal(env.WINDIR, 'C:\\Windows');
  assert.equal(env.ProgramData, 'C:\\ProgramData');
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'PSModulePath', 'NODE_OPTIONS']) assert(!(key in env));
});

test('the historical checkout requires its pinned commit, tree and clean files', () => {
  const actual = [windowsBaseline.commit, windowsBaseline.tree, ''];
  const check = values => verifyHistoricalCheckout('/isolated', () => values.shift());
  check([...actual]);
  assert.throws(() => check([source.commit, ...actual.slice(1)]), /checkout commit/);
  assert.throws(() => check([actual[0], source.tree, '']), /checkout tree/);
  assert.throws(() => check([...actual.slice(0, 2), ' M package.json']), /dirty/);
});

test('staging binds the exact approved main, build and verification jobs, and original attempt', () => {
  const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_JOB: 'verify',
    GITHUB_REPOSITORY: repository, GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: source.commit, GITHUB_WORKFLOW_SHA: source.commit,
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF: `${repository}/${baselineWorkflow}@refs/heads/main`,
    PRERELEASE_RUN_ID: '99', GITHUB_RUN_ID: '21' };
  const repo = { full_name: repository, id: 71 };
  const run = { id: 21, run_attempt: 1, path: baselineWorkflow, event: 'workflow_dispatch', head_branch: 'main',
    head_sha: source.commit, repository: repo, head_repository: repo, status: 'in_progress' };
  const job = { head_sha: source.commit, run_attempt: 1, labels: ['windows-latest'] };
  const jobs = [{ ...job, id: 11, name: 'Build pinned Windows baseline', status: 'completed', conclusion: 'success' },
    { ...job, id: 12, name: 'Verify installed Windows baseline', status: 'in_progress' }];
  const check = (envOverride = {}, runOverride = {}, verifyOverride = {}) => baselineHost('verify', {
    env: { ...env, ...envOverride }, platform: 'win32', arch: 'x64', readCheckout: () => source,
    checkMain: value => assert.deepEqual(value, source), checkApproval: (_, id) => assert.equal(id, 99),
    get: endpoint => endpoint.endsWith('/jobs?per_page=100')
      ? { jobs: [jobs[0], { ...jobs[1], ...verifyOverride }] } : { ...run, ...runOverride },
  });
  assert.deepEqual(check(), { workflow, verifyJobId: 12 });
  assert.throws(() => check({ GITHUB_RUN_ATTEMPT: '2' }), /original hosted/);
  assert.throws(() => check({}, { run_attempt: 2 }), /original official/);
  assert.throws(() => check({}, {}, { labels: ['self-hosted', 'windows-latest'] }), /runner/);
  assert.throws(() => check({ PRERELEASE_RUN_ID: '100' }), /99/);

  const head = 'd'.repeat(40);
  const branch = 'baseline-pr';
  const rehearsal = { head, branch };
  const rehearsalEnv = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/1141/merge',
    BASELINE_PR_HEAD: head, GITHUB_HEAD_REF: branch, GITHUB_BASE_REF: 'dev' };
  const rehearsalRun = { event: 'pull_request', head_branch: branch, head_sha: head };
  const checkRehearsal = () => baselineHost('verify', {
    env: { ...env, ...rehearsalEnv }, platform: 'win32', arch: 'x64', readCheckout: () => source,
    checkMain: () => assert.fail('Rehearsal cannot use main approval'),
    checkApproval: () => assert.fail('Rehearsal cannot use Prerelease approval'),
    get: endpoint => endpoint.endsWith('/jobs?per_page=100')
      ? { jobs: jobs.map(job => ({ ...job, head_sha: head })) } : { ...run, ...rehearsalRun },
  });
  const result = checkRehearsal();
  assert.deepEqual(result.workflow.rehearsal, rehearsal);
  assert(!Object.hasOwn(result.workflow, 'prereleaseRunId'));
  assert.equal(baselineArtifactName(21, rehearsal), 'desktop-windows-baseline-rehearsal-21-1');
  assert.throws(() => verifyBaselineBuild({ ...build, workflow: result.workflow }, workflow), /workflow source/);
});

test('baseline evidence rejects substituted source, runtime, ZIP, job and installed seal', () => {
  const receipt = { schema: 1, build, artifact, installed, verifyJobId: 12 };
  const expected = { build, artifact, installed, verifyJobId: 12 };
  verifyBaselineBuild(build, workflow);
  verifyBaselineReceipt(receipt, expected);
  assert.throws(() => verifyBaselineBuild({ ...build, baseline: { ...windowsBaseline, tree: source.tree } }, workflow), /source/);
  assert.throws(() => verifyBaselineBuild({ ...build, release: { ...release, version: '0.20.1' } }, workflow), /source declaration/);
  assert.throws(() => verifyBaselineReceipt({ ...receipt, artifact: { ...artifact, digest: `sha256:${hash('1')}` } }, expected), /ZIP/);
  assert.throws(() => verifyBaselineReceipt({ ...receipt, verifyJobId: 13 }, expected), /job/);
  const wrongInstall = { ...installed, seal: { ...seal, archiveSha256: hash('2') } };
  assert.throws(() => verifyBaselineReceipt({ ...receipt, installed: wrongInstall }, { ...expected, installed: wrongInstall }), /setup seal/);
});

test('installer digest binds the bytes even when a substitute has the same size', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'windows-baseline-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, baselineInstaller);
  await writeFile(file, exe);
  await verifyBaselineInstaller(file, installer);
  await writeFile(file, Buffer.alloc(exe.length));
  await assert.rejects(verifyBaselineInstaller(file, installer), /SHA-256/);
});

test('the approved candidate can advance independently of the pinned Tester baseline', () => {
  requireUpgradeVersions('0.8.1', '0.20.2', '0.20.2');
  requireUpgradeVersions('0.10.0', '0.21.0', '0.21.0');
  assert.throws(() => requireUpgradeVersions('0.7.2', '0.20.2', '0.20.2'), /upgrade/);
  assert.throws(() => requireUpgradeVersions('0.8.1', '0.19.2', '0.19.2'), /upgrade/);
  assert.throws(() => requireUpgradeVersions('0.8.1', '0.20.2', '0.20.1'), /differ/);
  assert.throws(() => requireUpgradeVersions('0.8.1-beta', '0.20.2', '0.20.2'), /stable/);
});
