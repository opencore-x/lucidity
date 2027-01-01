import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { DaemonReleaseSchema } from '@lucidity/shared';
import { assembleDaemonRelease } from '../../daemon/dist/updates/assembleRelease.js';
import { archiveUrl } from '../../../scripts/daemon-archives/plan.mjs';
import { provisionHostedNode } from '../../../scripts/desktop-release/hosted-node.mjs';
import { inspectManagedPack, positiveId } from '../../../scripts/desktop-release/managed-input.mjs';
import { installWindows } from '../../../scripts/desktop-release/install-windows.mjs';
import { findArtifacts, fileDigest, openArtifact } from '../../../scripts/desktop-release/runtime-artifacts.mjs';
import { baselineArtifactName, baselineEntries, baselineInstaller, baselineReleaseId, maxBaselineZip, runtimeArchive,
  sourceArchive, target, verifyBaselineBuild, verifyBaselineInstaller, verifyBaselineReceipt } from '../../../scripts/desktop-release/windows-baseline-receipt.mjs';
import { baselineHost, baselineInstallerEnv } from '../../../scripts/desktop-release/windows-baseline-host.mjs';
import { verifyHistoricalCheckout, windowsBaseline } from '../../../scripts/desktop-release/windows-baseline-source.mjs';
import { api } from '../../../scripts/prerelease/verify.mjs';
import { DesktopDaemonSetup } from '../src/daemonSetup.js';
import { prepareDaemonSetup } from './daemon-setup-payload.js';
import { finalizeDaemonSetup } from './finalize-daemon-payload.js';
import { catalogTrust } from './hosted-runtime-setup.js';
import { windowsTesterProduct } from './installer-config.mjs';
import { verifyInstaller } from './release-assets.mjs';
import { requireSpace } from './native-package-plan.mjs';

const read = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
const write = (file: string, value: unknown) => writeFile(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const verifier = (payload: string) => new DesktopDaemonSetup({ payload, retained: '', managed: '',
  apiUrl: 'https://api.lucidity.build', target, view: () => ({ auth: 'signed-out', connected: false, presence: null }) });

function trust() {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request')
    return catalogTrust(process.env.DESKTOP_CATALOG_PUBLIC_KEYS!, process.env.DESKTOP_CATALOG_KEYS_SHA256!);
  const { publicKey } = generateKeyPairSync('ed25519');
  const raw = JSON.stringify({ rehearsal: publicKey.export({ type: 'spki', format: 'pem' }) });
  return catalogTrust(raw, createHash('sha256').update(raw).digest('hex'));
}

async function prepare(work: string, historical: string) {
  verifyHistoricalCheckout(historical);
  requireSpace();
  await mkdir(work);
  const { archive, release } = inspectManagedPack({ commit: windowsBaseline.commit, tree: windowsBaseline.tree,
    daemon: windowsBaseline.daemonVersion }, join(historical, 'dist/npm-managed'), [target]);
  const keyMap = trust();
  const node = await provisionHostedNode(target, join(work, 'toolchain'));
  const native = (script: string, config: string, output: string) => JSON.parse(execFileSync(node.nodeBinary,
    [`../daemon/scripts/${script}.mjs`, config, output],
    { encoding: 'utf8', timeout: 20 * 60_000, stdio: ['ignore', 'pipe', 'inherit'] }));
  const sourceConfig = join(work, 'source.json');
  await write(sourceConfig, { archive, release, npmCli: node.npmCli });
  const runtime = native('prepare-release-build', sourceConfig, join(work, 'installations'));
  assert(runtime.platform === target);
  assert.deepEqual(runtime.release, release);
  const bundle = await prepareDaemonSetup({
    metadata: { schema: 1, platform: target, apiUrl: 'https://api.lucidity.build',
      bootstrap: { channel: 'internal', feedUrl: 'https://api.lucidity.my/computer-releases/catalogs/internal.json',
        keys: keyMap.keys, release } },
    runtimeDirectory: runtime.cwd, npmDirectory: node.npmDirectory, nodeBinary: node.nodeBinary, nodeLicense: node.nodeLicense,
  }, join(work, 'bundle'));
  const packConfig = join(work, 'pack.json');
  await write(packConfig, { bundle: { directory: bundle.directory, manifestSha256: bundle.manifestSha256 },
    release, archiveUrl: archiveUrl(release.version, target) });
  const packed = native('pack-runtime', packConfig, join(work, 'runtime.tgz'));
  assert(packed.platform === target && packed.output === join(work, 'runtime.tgz'));
  const staged = await assembleDaemonRelease({ release, sourceArchive: archive, runtimes: [packed] }, join(work, 'assets'));
  const final = await finalizeDaemonSetup(bundle, staged.release, join(work, 'final'));
  await write(join(work, 'prepared.json'), { manifestSha256: final.manifestSha256, release: staged.release,
    catalogKeysSha256: keyMap.sha256 });
  return final.directory;
}

async function collect(work: string, historical: string, workflow: unknown) {
  verifyHistoricalCheckout(historical);
  const prepared = await read(join(work, 'prepared.json'));
  const releaseId = baselineReleaseId(prepared);
  const output = join(historical, 'apps/desktop/release', releaseId + '-installer-windows-tester');
  const { artifact, installer, files } = await verifyInstaller(output, { allowUnsignedTest: true });
  assert(artifact.version === windowsBaseline.version && artifact.commit === windowsBaseline.commit &&
    artifact.tree === windowsBaseline.tree && artifact.releaseId === releaseId && artifact.platform === 'windows' &&
    artifact.arch === 'x64' && artifact.channel === 'windows-tester' && artifact.signing === 'test-only' &&
    artifact.daemonSetupSha256 === prepared.manifestSha256 && installer === baselineInstaller, 'Unexpected historical installer');
  const file = files.find(item => item.path === installer);
  assert(file);
  const checked = await verifier(join(output, 'win-unpacked/resources/daemon-setup')).verifyPayload('archive');
  assert(checked.id === prepared.manifestSha256 && 'archiveSha256' in checked, 'Unexpected packaged setup seal');
  assert.deepEqual(checked.manifest.bootstrap.release, prepared.release);
  const build = verifyBaselineBuild({
    schema: 1, workflow, baseline: windowsBaseline, releaseId, release: prepared.release,
    catalogKeysSha256: prepared.catalogKeysSha256,
    seal: { manifestSha256: checked.id, archiveSha256: checked.archiveSha256 },
    installer: { name: installer, size: file.size, sha512: file.sha512,
      sha256: await fileDigest(file.source, 'sha256', 'hex', file.size) },
  }, workflow);
  const assets = join(work, 'assets');
  await copyFile(file.source, join(assets, installer), constants.COPYFILE_EXCL);
  await write(join(assets, 'build.json'), build);
  console.log('baseline-phase: packed-installer-and-seal-verified');
}

async function observe(work: string, assets: string, build: ReturnType<typeof verifyBaselineBuild>) {
  await verifyBaselineInstaller(join(assets, baselineInstaller), build.installer);
  const env = baselineInstallerEnv();
  const binary = await installWindows({ directory: assets, installer: build.installer, destination: join(work, 'installed'),
    executable: `${windowsTesterProduct}.exe`, env, baselineVerification: true,
    report: (phase: string) => console.log(`baseline-phase: ${phase}`) });
  const powerShell = join(env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const version = execFileSync(powerShell, ['-NoProfile', '-NonInteractive', '-Command',
    '(Get-Item -LiteralPath $env:LUCIDITY_TEST_BINARY -ErrorAction Stop).VersionInfo.ProductVersion'], {
    env: { ...env, LUCIDITY_TEST_BINARY: binary }, encoding: 'utf8', timeout: 30_000,
  }).trim().replace(/^(\d+\.\d+\.\d+)\.0$/, '$1');
  assert.equal(version, windowsBaseline.version, 'Installed baseline version differs');
  console.log('baseline-phase: installed-version-verified');
  const checked = await verifier(join(work, 'installed/resources/daemon-setup')).verifyPayload('archive', build.seal);
  assert('archiveSha256' in checked);
  const release = DaemonReleaseSchema.parse(checked.manifest.bootstrap.release);
  assert.deepEqual(release, build.release, 'Installed baseline daemon declaration differs');
  catalogTrust(JSON.stringify(checked.manifest.bootstrap.keys), build.catalogKeysSha256);
  console.log('baseline-phase: installed-setup-seal-verified');
  const smoke = join(work, 'smoke');
  execFileSync(process.execPath, ['scripts/smoke.mjs', binary, smoke], { timeout: 180_000, env, stdio: 'inherit' });
  const result = await read(join(smoke, 'result.json'));
  assert(result.binary === binary && result.platform === 'win32' && result.arch === 'x64' &&
    result.signInGate === true && result.connection?.auth === 'signed-out', 'Missing signed-out installed baseline smoke');
  console.log('baseline-phase: signed-out-launch-verified');
  return { version, seal: { manifestSha256: checked.id, archiveSha256: checked.archiveSha256 }, release, signedOut: true };
}

async function verify(work: string) {
  const host = baselineHost('verify');
  assert(host?.verifyJobId);
  const { workflow, verifyJobId } = host;
  const rehearsal = workflow.rehearsal;
  const artifactSource = rehearsal ? { commit: rehearsal.head } : workflow.source;
  const [artifact] = findArtifacts(api, workflow.run, artifactSource, [baselineArtifactName(workflow.run.runId, rehearsal)],
    maxBaselineZip, rehearsal?.branch);
  assert.equal(artifact.id, positiveId(process.env.BASELINE_ARTIFACT_ID), 'ZIP differs from the original build job upload');
  assert.equal(artifact.digest, `sha256:${process.env.BASELINE_ARTIFACT_DIGEST}`, 'ZIP digest differs from the original upload');
  await mkdir(work);
  const assets = join(work, 'assets');
  await mkdir(assets);
  const reader = await openArtifact(artifact, join(work, 'artifact.zip'), baselineEntries);
  const build = verifyBaselineBuild(reader.json('build.json'), workflow);
  if (!rehearsal) assert.equal(build.catalogKeysSha256, process.env.DESKTOP_CATALOG_KEYS_SHA256, 'Build used a different catalog key map');
  const exe = join(assets, baselineInstaller);
  await reader.extract(baselineInstaller, exe, build.installer.size);
  const release = DaemonReleaseSchema.parse(build.release);
  for (const [name, declaration] of [[sourceArchive, release], [runtimeArchive, release.runtimeArchives![target]!]] as const) {
    const file = join(assets, name);
    await reader.extract(name, file, declaration.bytes);
    assert.equal(`sha512-${await fileDigest(file, 'sha512', 'base64', declaration.bytes)}`, declaration.integrity,
      'Baseline daemon archive differs from the sealed declaration');
  }
  console.log('baseline-phase: immutable-zip-and-runtime-verified');
  const installed = await observe(work, assets, build);
  const receipt = { schema: 1, build, artifact, verifyJobId, installed };
  verifyBaselineReceipt(receipt, { build, artifact, verifyJobId, installed });
  assert.deepEqual(baselineHost('verify'), host, 'Main or the original hosted job changed during verification');
  await write(join(work, 'receipt.json'), receipt);
  console.log('baseline-phase: independent-verifier-passed');
}

const [mode, directory, source, workflowFile] = process.argv.slice(2);
try {
  assert(directory && process.platform === 'win32' && process.arch === 'x64' &&
    process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted',
  'Require a disposable standard Windows x64 runner');
  const work = resolve(directory);
  assert.equal(await realpath(resolve(work, '..')), await realpath(process.env.RUNNER_TEMP!));
  assert(basename(work).startsWith('desktop-baseline'));
  if (mode === 'verify') await verify(work);
  else if (mode === 'prepare' && source) await prepare(work, resolve(source));
  else {
    assert(source && workflowFile && mode === 'collect');
    await collect(work, resolve(source), await read(workflowFile));
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
