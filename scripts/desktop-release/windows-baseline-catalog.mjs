import assert from 'node:assert/strict';
import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkout, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { assertAppendOnly, sha256 } from '../../infra/daemon-updates/activate-internal-catalog.mjs';
import { stageVerifiedWindowsBaseline } from '../daemon-archives/stage-windows-baseline.mjs';
import { api } from '../prerelease/verify.mjs';
import { activateOrigin, extendCatalog, readCatalogs, requireDistributionRun, requireOwnerApproval,
  trustedKeys, verifyPublicEvidence } from './hosted-distribution.mjs';
import { positiveId, verifyDesktopApproval } from './managed-input.mjs';
import { baselineReleaseId, target } from './windows-baseline-receipt.mjs';
import { windowsBaseline } from './windows-baseline-source.mjs';

export const baselineCatalogWorkflow = '.github/workflows/desktop-windows-baseline-catalog.yml';
const environment = 'desktop-catalog';
const planIds = ['archiveVerificationRun', 'baselineArtifact', 'baselineEvidence', 'baselineRun', 'prereleaseRun'];
const digests = ['keysSha256', 'previousSha256'];

export function readBaselineCatalogPlan(raw) {
  assert(typeof raw === 'string' && Buffer.byteLength(raw) <= 4096, 'Missing or oversized baseline catalog plan');
  const plan = JSON.parse(raw);
  assert.deepEqual(Object.keys(plan).sort(), [...planIds, ...digests].sort(), 'Unexpected baseline catalog plan inputs');
  for (const key of planIds) positiveId(plan[key]);
  for (const key of digests) assert.match(plan[key], /^[a-f0-9]{64}$/);
  return plan;
}

function baselineEntries(previous, build) {
  assert(previous.schema === 2 && previous.channel === 'internal', 'Expected the internal predecessor catalog');
  assert.deepEqual(build.baseline, windowsBaseline, 'Unexpected Tester baseline source');
  const release = build.release;
  assert.equal(release.version, windowsBaseline.daemonVersion, 'Unexpected baseline daemon version');
  assert.deepEqual(release.platforms, [target], 'Require the Windows-only baseline daemon');
  assert.equal(build.releaseId, baselineReleaseId(build.seal), 'Unexpected Tester release identity');
  // The scheduler and shutdown backports retain the published daemon compatibility.
  const published = previous.daemons.find(daemon => daemon.artifact.version === '0.19.0');
  assert(published?.artifact.platforms.includes(target) && published.clientProtocols.includes(1),
    'Missing compatible published Windows daemon declaration');
  const { artifact: _oldRelease, ...compatibility } = published;
  const client = { releaseId: build.releaseId, platform: 'windows', version: windowsBaseline.version, protocols: [1] };
  return { release, client, compatibility };
}

export function assertBaselineCatalogDelta(previous, next, build) {
  const { release, client, compatibility } = baselineEntries(previous, build);
  assertAppendOnly(previous, next);
  assert.equal(next.daemons.length, previous.daemons.length + 1, 'Append exactly one baseline daemon');
  assert.equal(next.clients.length, previous.clients.length + 1, 'Append exactly one baseline Tester client');
  assert.deepEqual(next.daemons.at(-1), { artifact: release, ...compatibility }, 'Unexpected appended baseline daemon');
  const generation = 1 + Math.max(0, ...previous.clients.filter(item => item.platform === 'windows').map(item => item.generation));
  assert.deepEqual(next.clients.at(-1), {
    id: client.releaseId, generation, platform: client.platform, appVersion: client.version, protocols: client.protocols,
    minimumDaemon: release.version, recommendedDaemon: release.version, supported: true,
  }, 'Unexpected appended baseline Tester client');
}

export function extendBaselineCatalog(previous, build, now) {
  const { release, client, compatibility } = baselineEntries(previous, build);
  assert(!previous.daemons.some(entry => entry.artifact.version === release.version), 'Baseline daemon already exists');
  assert(!previous.clients.some(entry => entry.id === client.releaseId), 'Baseline Tester client already exists');
  const next = extendCatalog(previous, release, compatibility, [client], now);
  assertBaselineCatalogDelta(previous, next, build);
  return next;
}

export function baselineCatalogProof(source, plan, build, sequence) {
  return sha256(JSON.stringify({ commit: source.commit, tree: source.tree, plan, releaseId: build.releaseId,
    release: build.release, installer: build.installer, seal: build.seal, sequence }));
}

export function preflightBaselineCatalog(env, services) {
  return baselineCatalog(env, services, true);
}

export function activateBaselineCatalog(env, services) {
  return baselineCatalog(env, services, false);
}

async function baselineCatalog(env, { parseCatalog, catalogDaemonSupported, verifyManifest, signCatalog,
  get = api, readCheckout = checkout, checkMain = requireMain, checkApproval = verifyDesktopApproval,
  readLive = readCatalogs, stageBaseline = stageVerifiedWindowsBaseline, activate = activateOrigin }, preflight) {
  assert.equal(env.GITHUB_JOB, preflight ? 'preflight' : 'catalog', 'Run the matching baseline catalog job');
  const source = readCheckout();
  requireDistributionRun(source, env, baselineCatalogWorkflow);
  const plan = readBaselineCatalogPlan(env.BASELINE_CATALOG_PLAN);
  const guard = () => {
    assert.deepEqual(readCheckout(), source, 'Baseline catalog checkout changed');
    checkMain(source);
    checkApproval(source, positiveId(plan.prereleaseRun));
    requireOwnerApproval(get, preflight ? undefined : positiveId(env.GITHUB_RUN_ID), environment, env.DESKTOP_RELEASE_OWNER);
  };
  guard();
  const keys = trustedKeys(env.DESKTOP_CATALOG_PUBLIC_KEYS, plan.keysSha256);
  const previousRaw = await readLive();
  assert.equal(sha256(previousRaw), plan.previousSha256, 'Live predecessor differs from the reviewed digest');
  const previous = verifyManifest(previousRaw, { keys, channel: 'internal' }).manifest;
  assert(isAbsolute(env.RUNNER_TEMP ?? ''), 'Require an absolute runner temporary directory');
  const root = await mkdtemp(join(env.RUNNER_TEMP, 'windows-baseline-catalog-'));
  try {
    const staged = await stageBaseline({ main: source.commit, prereleaseRunId: plan.prereleaseRun,
      baselineRunId: plan.baselineRun, artifactId: plan.baselineArtifact, evidenceArtifactId: plan.baselineEvidence,
      directory: join(root, 'release') }, { get, readCheckout, checkMain, checkApproval });
    assert.equal(staged.build.catalogKeysSha256, plan.keysSha256, 'Installed baseline used another catalog key map');
    assert.deepEqual(staged.build.release, staged.release, 'Runtime declaration differs from the installed baseline');
    verifyPublicEvidence(get, source, plan.archiveVerificationRun, staged.release, { originalAttempt: true });
    const next = parseCatalog(extendBaselineCatalog(previous, staged.build));
    assertBaselineCatalogDelta(previous, next, staged.build);
    assert(catalogDaemonSupported(next, staged.release.version), 'The predecessor policy does not support the baseline daemon');

    assert.equal(await readLive(), previousRaw, 'Live predecessor changed during baseline validation');
    guard();
    const proof = baselineCatalogProof(source, plan, staged.build, next.sequence);
    if (preflight) return { proof, releaseId: staged.build.releaseId, daemonVersion: staged.release.version,
      previousSha256: plan.previousSha256, sequence: next.sequence, archiveVerificationRun: positiveId(plan.archiveVerificationRun) };
    assert.equal(env.CHECKED_BASELINE, proof, 'Baseline evidence differs from the uncredentialed preflight');
    assert(env.DESKTOP_CATALOG_SIGNING_KEY && env.DESKTOP_CATALOG_KEY_ID, 'Configure the catalog signing identity');
    const signed = (await signCatalog(next, { keys, keyId: env.DESKTOP_CATALOG_KEY_ID,
      privateKey: env.DESKTOP_CATALOG_SIGNING_KEY, artifacts: staged.paths, previous: previousRaw })) + '\n';
    assert.deepEqual(verifyManifest(signed, { keys, channel: 'internal' }).manifest, next, 'Signed baseline catalog differs');
    await activate(root, plan.previousSha256, signed, env, guard);
    assert.equal(await readLive(), signed, 'The baseline envelope is not live on both API hosts');
    verifyManifest(signed, { keys, channel: 'internal' });
    return { catalogSha256: sha256(signed), sequence: next.sequence, releaseId: staged.build.releaseId };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, ...extra] = process.argv.slice(2);
    assert(['preflight', 'activate'].includes(mode) && !extra.length, 'Choose the baseline catalog preflight or activation stage');
    const { ReleaseCatalogSchema, catalogDaemonSupported } = await import('../../packages/shared/dist/index.js');
    const { verifyReleaseManifest: verifyManifest } = await import('../../apps/daemon/dist/updates/releases.js');
    const checks = { parseCatalog: value => ReleaseCatalogSchema.parse(value), catalogDaemonSupported, verifyManifest };
    if (mode === 'preflight') {
      const result = await preflightBaselineCatalog(process.env, checks);
      await appendFile(process.env.GITHUB_OUTPUT, `proof=${result.proof}\n`);
      await appendFile(process.env.GITHUB_STEP_SUMMARY, [
        `Append Tester \`${result.releaseId}\` and Windows daemon ${result.daemonVersion} at sequence ${result.sequence}.`,
        `Reviewed live predecessor SHA-256 \`${result.previousSha256}\`.`,
        `[Full public SHA-512 verification](https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${result.archiveVerificationRun}).`, '',
        'An older Windows daemon that has recorded a failure for its recommended 0.19.0 can select the appended 0.19.1 as a fallback.',
      ].join('\n\n'));
    } else {
      const { signReleaseCatalog: signCatalog } = await import('../../apps/daemon/dist/updates/signCatalog.js');
      const result = await activateBaselineCatalog(process.env, { ...checks, signCatalog });
      await appendFile(process.env.GITHUB_OUTPUT, `catalog_sha256=${result.catalogSha256}\n`);
      await appendFile(process.env.GITHUB_STEP_SUMMARY,
        `Verified baseline Tester ${result.releaseId} on both API hosts at catalog sequence ${result.sequence} (${result.catalogSha256}).\n`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
