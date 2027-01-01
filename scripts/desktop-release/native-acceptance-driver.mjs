import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkout, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { sha256 } from '../../infra/daemon-updates/activate-internal-catalog.mjs';
import { api, repository } from '../prerelease/verify.mjs';
import { readCatalogs, readPlan, requireOwnerApproval, trustedKeys, withArtifact } from './hosted-distribution.mjs';
import { positiveId, verifyDesktopApproval } from './managed-input.mjs';
import { acceptanceReceipt, nativeAcceptanceWorkflow, nativeTargets, readinessReceipt, verifyWindowsReadiness } from './native-acceptance.mjs';
import { withNativeAcceptanceInputs } from './native-acceptance-inputs.mjs';
import { observeMacAcceptance, observeMacReadiness } from './native-acceptance-mac.mjs';
import { nativeObservation, verifyNativeObservations } from './native-acceptance-aggregation.mjs';
import { observeWindowsFreshAcceptance, observeWindowsReadiness, observeWindowsUpgradeAcceptance } from './native-acceptance-windows.mjs';
import { verifyWindowsBaseline, withWindowsBaselineInstaller } from './native-windows-baseline.mjs';
import { credentials } from './rehearsal/flow.mjs';
import { downloadMacBaseline } from './rehearsal/mac-baseline.mjs';

const main = 'refs/heads/main';
const sha = /^[a-f0-9]{64}$/;
const scenarios = ['readiness', 'fresh', 'upgrade', 'aggregate'];

export function nativeInputs(env) {
  const scenario = env.NATIVE_SCENARIO;
  assert(scenarios.includes(scenario), 'Expected a supported native scenario');
  const catalogSha256 = env.CATALOG_SHA256, keysSha256 = env.KEYS_SHA256;
  assert(sha.test(catalogSha256 ?? '') && sha.test(keysSha256 ?? ''), 'Pin the reviewed catalog bytes and key map');
  const prereleaseRun = positiveId(env.PRERELEASE_RUN);
  if (scenario === 'readiness') {
    assert(!env.CATALOG_RUN && !env.RELEASE_PLAN, 'Readiness runs before catalog activation');
    const windows = env.NATIVE_TARGET === 'windows-x64';
    assert(windows || !env.WINDOWS_BASELINE_RUN, 'Only Windows readiness uses an explicit official staging run');
    return { scenario, catalogSha256, keysSha256, prereleaseRun,
      ...(windows && { windowsBaselineRun: positiveId(env.WINDOWS_BASELINE_RUN) }) };
  }
  assert(!env.WINDOWS_BASELINE_RUN, 'Post-activation Windows acceptance must use the baseline bound to readiness');
  const catalogRun = positiveId(env.CATALOG_RUN);
  const plan = readPlan(env.RELEASE_PLAN);
  assert(positiveId(plan.prereleaseRun) === prereleaseRun && plan.keysSha256 === keysSha256,
    'Inputs differ from the reviewed activation plan');
  return { scenario, catalogSha256, keysSha256, prereleaseRun, catalogRun, plan };
}

export function nativeJob(source, scenario, { env = process.env, get = api,
  platform = process.platform, arch = process.arch } = {}) {
  const target = env.NATIVE_TARGET;
  const aggregate = scenario === 'aggregate';
  const runner = nativeTargets.find(([name, , os, cpu]) => name === target && os === platform && cpu === arch)?.[1];
  assert(runner && env.RUNNER_OS === (platform === 'win32' ? 'Windows' : 'macOS') &&
    env.RUNNER_ARCH === (arch === 'arm64' ? 'ARM64' : 'X64') &&
    scenarios.includes(scenario), 'This scenario requires a supported native runner');
  assert(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    env.GITHUB_JOB === (aggregate ? 'acceptance' : 'native') &&
    env.GITHUB_REPOSITORY === repository && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REF === main && env.GITHUB_SHA === source.commit && env.RELEASE_COMMIT === source.commit &&
    env.GITHUB_WORKFLOW_SHA === source.commit && env.GITHUB_WORKFLOW_REF === `${repository}/${nativeAcceptanceWorkflow}@${main}` &&
    env.GITHUB_RUN_ATTEMPT === '1', 'Dispatch a fresh native acceptance run on exact main');
  const run = positiveId(env.GITHUB_RUN_ID);
  const { jobs } = get(`actions/runs/${run}/attempts/1/jobs?per_page=100`);
  const live = get(`actions/runs/${run}`);
  assert(live.id === run && live.run_attempt === 1 && live.status === 'in_progress' && live.path === nativeAcceptanceWorkflow &&
    live.event === 'workflow_dispatch' && live.head_branch === 'main' && live.head_sha === source.commit &&
    live.repository?.full_name === repository && live.head_repository?.full_name === repository &&
    live.repository.id === live.head_repository.id, 'The live native run differs from the reviewed candidate');
  const name = aggregate ? `Native acceptance (${target})` : scenario === 'readiness'
    ? `Native readiness (${target})` : `Native observation (${target}, ${scenario})`;
  const matching = jobs.filter(item => item.name === name);
  assert.equal(matching.length, 1, 'Expected one live native job for this scenario');
  const [job] = matching;
  assert(job.run_attempt === 1 && job.status === 'in_progress' && job.runner_group_name === 'GitHub Actions' &&
    job.labels?.includes(runner) && Number.isFinite(Date.parse(job.started_at)), 'Unexpected hosted native job');
  if (!aggregate) requireOwnerApproval(get, run, `desktop-native-${scenario}-${target}`, env.DESKTOP_RELEASE_OWNER);
  return { run, attempt: 1, job: positiveId(job.id), target, platform, arch, startedAt: Date.parse(job.started_at),
    repositoryId: positiveId(live.repository.id) };
}

export async function observeReviewedCatalog(expected, read, observe) {
  const before = await read();
  assert.equal(sha256(before), expected, 'Live catalog differs from the reviewed predecessor');
  await observe(before);
  const after = await read();
  assert(after === before, 'Live catalog changed during readiness');
}

async function writeResult(directory, context, phase, name, body) {
  const folder = join(directory, `native-${phase}-${context.run}-${context.attempt}-${context.target}`);
  await mkdir(folder, { mode: 0o700 });
  const file = join(folder, name);
  await writeFile(file, JSON.stringify(body) + '\n', { flag: 'wx', mode: 0o600 });
  await appendFile(process.env.GITHUB_OUTPUT, `receipt=${file}\n`);
}

async function readNativeProof(directory, artifact, name) {
  const scratch = await mkdtemp(join(directory, 'native-proof-'));
  try { return await withArtifact(scratch, String(artifact.id), artifact, [name], reader => reader.json(name)); }
  finally { await rm(scratch, { recursive: true, force: true }); }
}

async function mainDriver(setStage) {
  const env = process.env;
  const ticket = env.CLERK_TICKET;
  delete env.CLERK_TICKET;
  const inputs = nativeInputs(env);
  const source = checkout();
  requireMain(source);
  const context = nativeJob(source, inputs.scenario);
  verifyDesktopApproval(source, inputs.prereleaseRun);
  const aggregate = inputs.scenario === 'aggregate';
  if (aggregate) assert(!ticket, 'The aggregation job must not receive a sign-in ticket');
  if (!aggregate) setStage('disposable account and unexpired ticket');
  const identity = aggregate ? undefined : credentials({ ...env, CLERK_TICKET: ticket });
  const notes = { stage: setStage, report: (phase, status) => console.log(`${phase}: ${status}`) };
  const directory = env.RUNNER_TEMP;
  const { startedAt } = context;
  const windows = context.platform === 'win32';
  const readProof = (artifact, name) => readNativeProof(directory, artifact, name);
  const verifyBaseline = (runId, before) => verifyWindowsBaseline({ get: api, readProof, source, runId, before,
    prereleaseRun: inputs.prereleaseRun, keysSha256: inputs.keysSha256 });
  const verifyWindowsApproval = id => requireOwnerApproval(api, id, 'desktop-native-readiness-windows-x64', env.DESKTOP_RELEASE_OWNER);

  if (inputs.scenario === 'readiness') {
    const keys = trustedKeys(env.DESKTOP_CATALOG_PUBLIC_KEYS, inputs.keysSha256);
    const { verifyReleaseManifest } = await import('../../apps/daemon/dist/updates/releases.js');
    const { catalogDaemonSupported } = await import('../../packages/shared/dist/index.js');
    setStage('reviewed predecessor and baseline');
    const signed = raw => verifyReleaseManifest(raw, { keys, channel: 'internal' }).manifest;
    let windowsBaseline;
    await observeReviewedCatalog(inputs.catalogSha256, async () => {
      const raw = await readCatalogs();
      signed(raw);
      return raw;
    }, async raw => {
      const catalog = signed(raw);
      if (windows) {
        const stage = await verifyBaseline(inputs.windowsBaselineRun, startedAt);
        await withWindowsBaselineInstaller({ directory, stage, catalog, keys, catalogDaemonSupported },
          baseline => observeWindowsReadiness({ baseline, identity, ...notes }));
        windowsBaseline = stage.reference;
      } else {
        const baseline = await downloadMacBaseline();
        assert(catalog.schema === 2 && !catalog.distributionPaused && catalogDaemonSupported(catalog, baseline.daemon),
          'The reviewed predecessor does not support the pinned baseline daemon');
        await observeMacReadiness({ source, baseline, identity, ...notes });
      }
    });
    setStage('readiness receipt');
    requireMain(source);
    assert.deepEqual(nativeJob(source, inputs.scenario), context);
    await writeResult(directory, context, 'readiness', 'acceptance.json',
      readinessReceipt({ source, catalogSha256: inputs.catalogSha256, ...context, windowsBaseline }));
    return;
  }

  setStage('approved catalog activation and staged inputs');
  const result = await withNativeAcceptanceInputs({ directory, source, target: context.target, publicKeys: env.DESKTOP_CATALOG_PUBLIC_KEYS,
    plan: inputs.plan, catalogRun: inputs.catalogRun, catalogSha256: inputs.catalogSha256,
    releaseOwner: env.DESKTOP_RELEASE_OWNER, startedAt }, async candidate => {
    let stage;
    if (windows && inputs.scenario !== 'fresh') {
      setStage('Windows readiness baseline bound to the reviewed predecessor');
      ({ baseline: stage } = await verifyWindowsReadiness({ get: api, readProof, source,
        predecessor: inputs.plan.previousSha256, readinessRunId: inputs.plan.nativeReadinessRun,
        before: candidate.activationStarted, verifyBaseline, verifyWindowsApproval,
      }));
    }
    const windowsBaseline = stage?.reference;
    if (aggregate) {
      setStage('verify both completed native observations');
      await verifyNativeObservations({ get: api, source, inputs, context, candidate, activationFinished: candidate.activationFinished,
        releaseOwner: env.DESKTOP_RELEASE_OWNER, readObservation: readProof, windowsBaseline });
      return acceptanceReceipt({
        source, catalogRun: inputs.catalogRun, catalogSha256: inputs.catalogSha256, ...context,
        installer: candidate.installer, installerZipDigest: candidate.installerZipDigest, releaseId: candidate.releaseId,
        installedDaemonSeal: candidate.daemonSetupSha256, windowsBaseline,
      });
    }
    if (windows) {
      if (stage) {
        const { catalogDaemonSupported } = await import('../../packages/shared/dist/index.js');
        await withWindowsBaselineInstaller({ directory, stage, catalog: candidate.catalog, keys: candidate.keys, catalogDaemonSupported },
          baseline => observeWindowsUpgradeAcceptance({ source, candidate, baseline, identity, ...notes }));
      } else await observeWindowsFreshAcceptance({ source, candidate, identity, ...notes });
    } else {
      const baseline = inputs.scenario === 'upgrade' ? await downloadMacBaseline() : undefined;
      const installedSeal = await observeMacAcceptance({ source, candidate, baseline, identity, ...notes });
      assert.equal(installedSeal, candidate.daemonSetupSha256, 'The observed daemon seal differs from the verified installer');
    }
    return nativeObservation({ source, inputs, context, candidate, windowsBaseline }, inputs.scenario);
  });
  setStage(aggregate ? 'acceptance receipt' : 'observation record');
  assert.deepEqual(nativeJob(source, inputs.scenario), context);
  await writeResult(directory, context, inputs.scenario, aggregate ? 'acceptance.json' : 'observation.json', result);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let stage = 'protected workflow inputs';
  try { await mainDriver(value => { stage = value; console.log(value); }); }
  catch {
    console.error(`Native Desktop observation failed during ${stage}.`);
    process.exitCode = 1;
  } finally { delete process.env.CLERK_TICKET; }
}
