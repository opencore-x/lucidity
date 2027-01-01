import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { DaemonReleaseSchema, DaemonRuntimeArchiveSchema } from '@lucidity/shared';
import { archiveUrl, PLATFORMS } from '../../../scripts/daemon-archives/plan.mjs';
import { requireHostedSigningHost, signingRun, signingWorkflow } from '../../../scripts/desktop-release/hosted-signing-host.mjs';
import { fetchManagedInput, positiveId, verifyDesktopApproval, verifyInputRun } from '../../../scripts/desktop-release/managed-input.mjs';
import { fetchVerifiedRuntime, fileDigest, findArtifacts, maxArtifactBytes, openArtifact,
  type preflightRuntimeInputs } from '../../../scripts/desktop-release/runtime-artifacts.mjs';
import { requireHostedWindowsTester, verifyCompletedSigning, verifyTesterRelease } from '../../../scripts/desktop-release/windows-tester.mjs';
import { installWindows } from '../../../scripts/desktop-release/install-windows.mjs';
import { api } from '../../../scripts/prerelease/verify.mjs';
import { assembleDaemonRelease } from '../../daemon/dist/updates/assembleRelease.js';
import { finalizeDaemonSetup } from './finalize-daemon-payload.js';
import { assembleHostedSetup, catalogTrust, hostedNodeProbeTimeout } from './hosted-runtime-setup.js';
import { signMacDaemonSetup } from './mac-daemon-signing.js';
import { checkout, planPackaging, requireMain, requireSpace } from './native-package-plan.mjs';
import { nativePackage } from './native-package.mjs';
import { windowsTesterProduct } from './installer-config.mjs';
import { DesktopDaemonSetup } from '../src/daemonSetup.js';

const macTargets = ['darwin-arm64', 'darwin-x64'] as const;
const windowsTarget = 'win32-x64';
const read = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
const write = (file: string, value: unknown) => writeFile(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
type RuntimePlan = Awaited<ReturnType<typeof preflightRuntimeInputs>>;
type Trust = ReturnType<typeof catalogTrust>;
type Bundle = Pick<Awaited<ReturnType<typeof assembleHostedSetup>>, 'directory' | 'manifestSha256'>;

function required(name: string) {
  const value = process.env[name];
  if (!value) throw Error(`Set ${name}`);
  return value;
}

function nativeNode(bundle: Bundle, platform: string, version: string) {
  const node = join(bundle.directory, platform === windowsTarget ? 'node.exe' : 'node');
  const result = execFileSync(node, ['-p', 'process.platform + "-" + process.arch + " " + process.version'],
    { encoding: 'utf8', timeout: hostedNodeProbeTimeout(platform) }).trim();
  assert.equal(result, `${platform} ${version}`, 'Staged Node did not start as its declared version and architecture');
  return node;
}

async function setup(plan: RuntimePlan, platform: string, trust: Trust, work: string) {
  const incoming = join(work, `input-${platform}`);
  const { input, receipt } = await fetchVerifiedRuntime(plan, platform, incoming);
  try {
    const { directory, manifestSha256 } = await assembleHostedSetup(input, receipt.archive, plan.managed.release,
      trust, join(work, `setup-${platform}`));
    const bundle = { directory, manifestSha256 };
    nativeNode(bundle, platform, receipt.toolchain.node);
    return { bundle, nodeVersion: receipt.toolchain.node };
  } finally { await rm(incoming, { recursive: true, force: true }); }
}

async function pack(plan: RuntimePlan, bundle: Bundle, platform: string, nodeVersion: string, output: string) {
  const release = plan.managed.release;
  const file = join(bundle.directory, '..', `pack-${platform}.json`);
  await write(file, { bundle: { directory: bundle.directory, manifestSha256: bundle.manifestSha256 },
    release, archiveUrl: archiveUrl(release.version, platform) });
  const node = nativeNode(bundle, platform, nodeVersion);
  const result = JSON.parse(execFileSync(node, ['../daemon/scripts/pack-runtime.mjs', file, output],
    { encoding: 'utf8', timeout: 16 * 60_000, stdio: ['ignore', 'pipe', 'inherit'] }));
  assert(result.platform === platform && result.output === output, 'Runtime packer returned a different platform or path');
  assert.deepEqual(result.release, release, 'Runtime packer changed the managed source declaration');
  return result;
}

function windowsReceipt(plan: RuntimePlan, trust: Trust, artifact: unknown) {
  return {
    schema: 1,
    platform: windowsTarget,
    commit: plan.source.commit, tree: plan.source.tree,
    runtimeRun: plan.run,
    managed: plan.managed,
    catalogTrustSha256: trust.sha256,
    artifact: DaemonRuntimeArchiveSchema.parse(artifact),
  };
}

async function packWindows(plan: RuntimePlan, trust: Trust, work: string) {
  assert(process.platform === 'win32' && process.arch === 'x64', 'Require a native Windows x64 runtime packer');
  signingRun(plan.source, 'windows');
  const { bundle, nodeVersion } = await setup(plan, windowsTarget, trust, work);
  const handoff = join(work, 'windows-output');
  await mkdir(handoff, { mode: 0o700 });
  const result = await pack(plan, bundle, windowsTarget, nodeVersion, join(handoff, 'runtime.tgz'));
  requireMain(plan.source);
  await write(join(handoff, 'runtime.json'), windowsReceipt(plan, trust, result.artifact));
  await rm(bundle.directory, { recursive: true, force: true });
}

async function fetchWindows(plan: RuntimePlan, trust: Trust, work: string, run: RuntimePlan['run'], expectedId?: number) {
  const name = `desktop-windows-runtime-${run.runId}-${run.attempt}`;
  const [artifact] = findArtifacts(api, run, plan.source, [name], maxArtifactBytes);
  if (expectedId !== undefined)
    assert.equal(artifact.id, expectedId, 'Windows artifact differs from the successful native job');
  const zip = join(work, 'windows.zip'), output = join(work, 'windows.tgz');
  try {
    const reader = await openArtifact(artifact, zip, ['runtime.tgz', 'runtime.json']);
    const receipt = reader.json('runtime.json');
    assert.deepEqual(receipt, windowsReceipt(plan, trust, receipt.artifact), 'Windows runtime differs from the verified matrix or catalog trust');
    assert.equal(receipt.artifact.archiveUrl, archiveUrl(plan.managed.release.version, windowsTarget), 'Wrong Windows archive URL');
    await reader.extract('runtime.tgz', output, receipt.artifact.bytes);
    assert.equal(`sha512-${await fileDigest(output, 'sha512', 'base64', receipt.artifact.bytes)}`, receipt.artifact.integrity,
      'Windows runtime digest differs from the native packing receipt');
    return { platform: windowsTarget, artifact: receipt.artifact, release: plan.managed.release, output };
  } finally { await rm(zip, { force: true }); }
}

async function prepareMac(plan: RuntimePlan, trust: Trust, work: string) {
  const run = requireHostedSigningHost(plan.source);
  requireSpace();
  const windows = await fetchWindows(plan, trust, work, run, positiveId(required('WINDOWS_ARTIFACT_ID')));
  const candidates = [];
  for (const platform of macTargets) {
    const prepared = await setup(plan, platform, trust, work);
    candidates.push({ platform, ...prepared });
  }
  const arm = candidates[0];
  const managed = fetchManagedInput({ runId: plan.managed.runId, artifactId: plan.managedArtifact.id,
    npmCli: join(arm.bundle.directory, 'npm/bin/npm-cli.js'), directory: join(work, 'managed') });
  assert.deepEqual(managed.release, plan.managed.release);
  assert.deepEqual(await read(join(work, 'managed', 'source.json')), plan.managed);
  requireMain(plan.source);
  await write(join(work, 'prepared.json'), { plan, catalogTrustSha256: trust.sha256, windows, candidates, sourceArchive: managed.archive });
}

async function signMac(work: string) {
  const { plan, windows, candidates, sourceArchive } = await read(join(work, 'prepared.json'));
  const source = checkout();
  assert.deepEqual(source, plan.source);
  requireMain(source);
  requireHostedSigningHost(source);
  verifyDesktopApproval(source, plan.managed.prereleaseRunId);
  const team = required('LUCIDITY_MAC_TEAM_ID'), identity = required('DESKTOP_SIGNING_IDENTITY');
  assert.deepEqual(candidates.map((item: { platform: string }) => item.platform), macTargets, 'Both staged Mac architectures are required');
  const signed = [], runtimes = [windows];
  for (const { platform, bundle, nodeVersion } of candidates) {
    requireSpace();
    const entitlements = { node: resolve(platform === 'darwin-arm64'
      ? 'scripts/node-arm64.entitlements.plist' : 'scripts/node-x64.entitlements.plist') };
    const payload = await signMacDaemonSetup({ bundle, identity, team, entitlements }, join(work, `signed-${platform}`));
    await rm(bundle.directory, { recursive: true, force: true });
    runtimes.push(await pack(plan, payload, platform, nodeVersion, join(work, `${platform}.tgz`)));
    signed.push(payload);
  }
  const { release } = await assembleDaemonRelease({ release: plan.managed.release, sourceArchive, runtimes }, join(work, 'runtime-release'));
  for (const item of runtimes) await rm(item.output);
  await rm(join(work, 'managed'), { recursive: true, force: true });
  const payloads = [];
  for (let index = 0; index < signed.length; index++) {
    requireSpace();
    const payload = signed[index];
    payloads.push(await finalizeDaemonSetup(payload, release, join(work, `final-${macTargets[index]}`)));
    await rm(payload.directory, { recursive: true, force: true });
  }
  const config = { target: 'mac-only', main: source.commit, payloads };
  const configPath = join(work, 'native-package.json');
  await write(configPath, config);
  const packaging = planPackaging(config, source);
  // Keep the existing source, installer receipts, disk and native smoke guards.
  process.env.PRERELEASE_RUN_ID = String(plan.managed.prereleaseRunId);
  nativePackage([configPath, '--execute']);
  const receipts = join(packaging.output, 'receipts');
  await mkdir(receipts);
  for (const build of packaging.builds)
    await copyFile(join(build.installer, 'artifact.json'), join(receipts, `${build.platform}.json`));
}

async function fetchTesterRelease(plan: RuntimePlan, trust: Trust, work: string) {
  const signingId = positiveId(required('DESKTOP_SIGNING_RUN_ID'));
  const run = verifyInputRun(api(`actions/runs/${signingId}`), signingId, plan.source, signingWorkflow);
  verifyCompletedSigning(run);
  const windows = await fetchWindows(plan, trust, work, run);
  await rm(windows.output);

  const name = `desktop-runtime-release-${run.runId}-${run.attempt}`;
  const [artifact] = findArtifacts(api, run, plan.source, [name], 3 * maxArtifactBytes + 514 * 1024 ** 2);
  const zip = join(work, 'runtime-release.zip');
  const version = plan.managed.release.version;
  const sourceName = `lucidity-${version}-source.tgz`;
  const entries = [sourceName, ...PLATFORMS.map(platform => `lucidity-${version}-${platform}.tgz`)];
  try {
    const reader = await openArtifact(artifact, zip, [...entries, 'release.json', 'artifacts.json']);
    const release = DaemonReleaseSchema.parse(reader.json('release.json'));
    verifyTesterRelease(release, plan.managed.release, windows.artifact);
    const declarations = [release, ...PLATFORMS.map(platform => release.runtimeArchives![platform]!)];
    for (const [index, entry] of entries.entries()) {
      const { bytes, integrity } = declarations[index]!;
      const output = join(work, entry);
      await reader.extract(entry, output, bytes);
      assert.equal(`sha512-${await fileDigest(output, 'sha512', 'base64', bytes)}`, integrity, `Release digest differs for ${entry}`);
      await rm(output);
    }
    return { release, run, artifact };
  } finally { await rm(zip, { force: true }); }
}

async function stageWindowsTester(plan: RuntimePlan, trust: Trust, work: string) {
  requireHostedWindowsTester(plan.source);
  requireSpace();
  const { release, run, artifact } = await fetchTesterRelease(plan, trust, work);
  const { bundle } = await setup(plan, windowsTarget, trust, work);
  const payload = await finalizeDaemonSetup(bundle, release, join(work, 'final-windows'));
  await rm(bundle.directory, { recursive: true, force: true });
  const config = { target: 'windows-tester', main: plan.source.commit, payloads: [payload] };
  const configPath = join(work, 'native-package.json');
  await write(configPath, config);
  const packaging = planPackaging(config, plan.source);
  process.env.PRERELEASE_RUN_ID = String(plan.managed.prereleaseRunId);
  nativePackage([configPath, '--execute']);

  // This installer registers the tester app for the current user. Run it only on the disposable hosted VM.
  const evidence = join(packaging.output, 'evidence');
  await mkdir(evidence);
  const installed = join(work, 'installed-tester');
  const directory = join(packaging.output, 'assets');
  const manifest = await read(join(directory, `tester-${plan.source.version}.json`));
  const installer = manifest.assets.find((asset: { name: string }) => asset.name === `Lucidity-Build-${plan.source.version}-windows-x64.exe`);
  assert(installer, 'The Windows tester manifest lacks its installer');
  const binary = await installWindows({ directory, installer, destination: installed, executable: `${windowsTesterProduct}.exe`,
    report: (phase: string) => console.log(`tester-phase: ${phase}`) });
  const env = { ...process.env };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const installedSetup = new DesktopDaemonSetup({ payload: join(installed, 'resources', 'daemon-setup'), target: windowsTarget,
    apiUrl: 'https://api.lucidity.build', retained: '', managed: '', view: () => ({ auth: 'signed-out', connected: false, presence: null }) });
  const installedPayload = await installedSetup.verifyPayload('archive');
  assert.equal(installedPayload.id, payload.manifestSha256, 'The installed setup manifest differs from the staged payload');
  execFileSync(process.execPath, ['scripts/smoke.mjs', binary, join(evidence, 'smoke')], { timeout: 180_000, stdio: 'inherit', env });
  const [build] = packaging.builds;
  assert(build);
  await copyFile(join(build.installer, 'artifact.json'), join(evidence, 'artifact.json'));
  await write(join(evidence, 'staging.json'), { source: plan.source, prereleaseRunId: plan.managed.prereleaseRunId,
    runtimeRun: plan.run, signingRun: run, runtimeReleaseArtifact: artifact, manifestSha256: installedPayload.id,
    catalogTrustSha256: trust.sha256, installedSignedOut: true });
  requireMain(plan.source);
}

async function main() {
  const [mode, output, ...extra] = process.argv.slice(2);
  assert(output && isAbsolute(output) && !extra.length && ['windows', 'prepare-mac', 'sign-mac', 'windows-tester'].includes(mode),
    'Usage: hosted-signing.mts windows|prepare-mac|sign-mac|windows-tester ABS_WORK_DIRECTORY');
  if (mode === 'sign-mac') return signMac(await realpath(output));
  const plan = JSON.parse(required('DESKTOP_RUNTIME_PLAN')) as RuntimePlan;
  const source = checkout();
  assert.deepEqual(source, plan.source);
  requireMain(source);
  verifyDesktopApproval(source, plan.managed.prereleaseRunId);
  const trust = catalogTrust(required('DESKTOP_CATALOG_PUBLIC_KEYS'), required('DESKTOP_CATALOG_KEYS_SHA256'));
  await mkdir(output, { mode: 0o700 });
  try {
    const work = await realpath(output);
    if (mode === 'windows') await packWindows(plan, trust, work);
    else if (mode === 'windows-tester') await stageWindowsTester(plan, trust, work);
    else await prepareMac(plan, trust, work);
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

void main().catch(error => { console.error(error.message); process.exitCode = 1; });
