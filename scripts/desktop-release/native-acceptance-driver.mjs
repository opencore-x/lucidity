import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkout, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { sha256 } from '../../infra/daemon-updates/activate-internal-catalog.mjs';
import { api, repository } from '../prerelease/verify.mjs';
import { distributionWorkflow, readCatalogs, requireOwnerApproval, trustedKeys, withArtifact } from './hosted-distribution.mjs';
import { positiveId, verifyDesktopApproval, verifyInputRun } from './managed-input.mjs';
import { withNativeAcceptanceInputs } from './native-acceptance-inputs.mjs';
import { observeMacAcceptance, observeMacReadiness } from './native-acceptance-mac.mjs';
import { macRunners, nativeObservation, verifyMacObservations } from './native-acceptance-aggregation.mjs';
import { credentials } from './rehearsal/flow.mjs';
import { downloadMacBaseline } from './rehearsal/mac-baseline.mjs';

export const nativeWorkflow = '.github/workflows/desktop-native-acceptance.yml';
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
    return { scenario, catalogSha256, keysSha256, prereleaseRun };
  }
  const catalogRun = positiveId(env.CATALOG_RUN);
  assert(typeof env.RELEASE_PLAN === 'string' && Buffer.byteLength(env.RELEASE_PLAN) <= 48_000, 'Supply the exact activation plan');
  const plan = JSON.parse(env.RELEASE_PLAN);
  assert(plan && positiveId(plan.prereleaseRun) === prereleaseRun && plan.keysSha256 === keysSha256,
    'Inputs differ from the reviewed activation plan');
  return { scenario, catalogSha256, keysSha256, prereleaseRun, catalogRun, plan };
}

export function nativeJob(source, scenario, { env = process.env, get = api,
  platform = process.platform, arch = process.arch } = {}) {
  const target = env.NATIVE_TARGET;
  const aggregate = scenario === 'aggregate';
  assert(platform === 'darwin' && Object.hasOwn(macRunners, arch) && target === `macos-${arch}` &&
    env.RUNNER_OS === 'macOS' && env.RUNNER_ARCH === (arch === 'arm64' ? 'ARM64' : 'X64') &&
    scenarios.includes(scenario), 'This scenario requires a supported native runner');
  assert(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    env.GITHUB_JOB === (aggregate ? 'acceptance' : 'native') &&
    env.GITHUB_REPOSITORY === repository && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REF === main && env.GITHUB_SHA === source.commit && env.RELEASE_COMMIT === source.commit &&
    env.GITHUB_WORKFLOW_SHA === source.commit && env.GITHUB_WORKFLOW_REF === `${repository}/${nativeWorkflow}@${main}` &&
    env.GITHUB_RUN_ATTEMPT === '1', 'Dispatch a fresh native acceptance run on exact main');
  const run = positiveId(env.GITHUB_RUN_ID);
  const { jobs } = get(`actions/runs/${run}/attempts/1/jobs?per_page=100`);
  const live = get(`actions/runs/${run}`);
  assert(live.id === run && live.run_attempt === 1 && live.status === 'in_progress' && live.path === nativeWorkflow &&
    live.event === 'workflow_dispatch' && live.head_branch === 'main' && live.head_sha === source.commit &&
    live.repository?.full_name === repository && live.head_repository?.full_name === repository &&
    live.repository.id === live.head_repository.id, 'The live native run differs from the reviewed candidate');
  const name = aggregate ? `Native acceptance (${target})` : scenario === 'readiness'
    ? `Native readiness (${target})` : `Native observation (${target}, ${scenario})`;
  const matching = jobs.filter(item => item.name === name);
  assert.equal(matching.length, 1, 'Expected one live native job for this scenario');
  const [job] = matching;
  assert(job.run_attempt === 1 && job.status === 'in_progress' && job.runner_group_name === 'GitHub Actions' &&
    job.labels?.includes(macRunners[arch]) && Number.isFinite(Date.parse(job.started_at)), 'Unexpected hosted native job');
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

function requirePriorActivation(source, run, startedAt) {
  const activation = verifyInputRun(api(`actions/runs/${run}`), run, source, distributionWorkflow);
  assert.equal(activation.attempt, 1, 'Require the original catalog activation attempt');
  const { jobs } = api(`actions/runs/${run}/attempts/1/jobs?per_page=100`);
  const matches = jobs.filter(job => job.name === 'Sign and activate the internal catalog');
  assert.equal(matches.length, 1, 'Missing the exact catalog activation job');
  const [job] = matches;
  const finishedAt = Date.parse(job.completed_at);
  assert(job.run_attempt === 1 && job.status === 'completed' && job.conclusion === 'success' &&
    job.runner_group_name === 'GitHub Actions' && job.labels?.includes('ubuntu-latest') &&
    finishedAt < startedAt, 'Catalog activation must finish before native observation');
  return finishedAt;
}

async function writeResult(directory, context, phase, name, body) {
  const folder = join(directory, `native-${phase}-${context.run}-${context.attempt}-${context.target}`);
  await mkdir(folder, { mode: 0o700 });
  const file = join(folder, name);
  await writeFile(file, JSON.stringify(body) + '\n', { flag: 'wx', mode: 0o600 });
  await appendFile(process.env.GITHUB_OUTPUT, `receipt=${file}\n`);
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
  const keys = trustedKeys(env.DESKTOP_CATALOG_PUBLIC_KEYS, inputs.keysSha256);
  const aggregate = inputs.scenario === 'aggregate';
  if (aggregate) assert(!ticket, 'The aggregation job must not receive a sign-in ticket');
  const identity = aggregate ? undefined : credentials({ ...env, CLERK_TICKET: ticket });
  const notes = { stage: setStage, report: (phase, status) => console.log(`${phase}: ${status}`) };
  const directory = env.RUNNER_TEMP;
  const { startedAt, repositoryId: _repositoryId, ...job } = context;

  if (inputs.scenario === 'readiness') {
    const { verifyReleaseManifest } = await import('../../apps/daemon/dist/updates/releases.js');
    const { catalogDaemonSupported } = await import('../../packages/shared/dist/index.js');
    setStage('reviewed predecessor and baseline');
    const signed = raw => verifyReleaseManifest(raw, { keys, channel: 'internal' }).manifest;
    await observeReviewedCatalog(inputs.catalogSha256, async () => {
      const raw = await readCatalogs();
      signed(raw);
      return raw;
    }, async raw => {
      const baseline = await downloadMacBaseline();
      const catalog = signed(raw);
      assert(catalog.schema === 2 && !catalog.distributionPaused && catalogDaemonSupported(catalog, baseline.daemon),
        'The reviewed predecessor does not support the pinned baseline daemon');
      await observeMacReadiness({ source, baseline, identity, ...notes });
    });
    setStage('readiness receipt');
    requireMain(source);
    assert.deepEqual(nativeJob(source, inputs.scenario), context);
    await writeResult(directory, context, 'readiness', 'acceptance.json', {
      schema: 1, source, catalogSha256: inputs.catalogSha256, ...job,
      checks: { browserSignIn: true, pairedSupportedDaemon: true, cleanup: true },
    });
    return;
  }

  setStage('approved catalog activation and staged inputs');
  const activationFinished = requirePriorActivation(source, inputs.catalogRun, startedAt);
  const result = await withNativeAcceptanceInputs({ directory, source, target: context.target, publicKeys: env.DESKTOP_CATALOG_PUBLIC_KEYS,
    plan: inputs.plan, catalogRun: inputs.catalogRun, catalogSha256: inputs.catalogSha256,
    releaseOwner: env.DESKTOP_RELEASE_OWNER }, async candidate => {
    if (aggregate) {
      setStage('verify both completed native observations');
      const scratch = await mkdtemp(join(directory, 'native-observations-'));
      try {
        await verifyMacObservations({ get: api, source, inputs, context, candidate, activationFinished,
          releaseOwner: env.DESKTOP_RELEASE_OWNER,
          readObservation: (artifact, name) => withArtifact(scratch, String(artifact.id), artifact,
            [name], reader => reader.json(name)),
        });
        return {
          schema: 1, source, catalogRun: inputs.catalogRun, catalogSha256: inputs.catalogSha256, ...job,
          installer: candidate.installer, installerZipDigest: candidate.installerZipDigest, releaseId: candidate.releaseId,
          installedDaemonSeal: candidate.daemonSetupSha256,
          checks: { freshPairedSetup: true, inPlaceUpgrade: true, profileRetained: true, daemonDataRetained: true },
        };
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    }
    const baseline = inputs.scenario === 'upgrade' ? await downloadMacBaseline() : undefined;
    const installedSeal = await observeMacAcceptance({ source, candidate, baseline, identity, ...notes });
    assert.equal(installedSeal, candidate.daemonSetupSha256, 'The observed daemon seal differs from the verified installer');
    return nativeObservation({ source, inputs, context, candidate }, inputs.scenario);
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
