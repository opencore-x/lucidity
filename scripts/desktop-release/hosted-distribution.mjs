import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createPublicKey } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { checkout, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { sshRule } from '../../infra/api/runner-firewall.mjs';
import { assertAppendOnly, limit, sha256 } from '../../infra/daemon-updates/activate-internal-catalog.mjs';
import { PLATFORMS } from '../daemon-archives/plan.mjs';
import { runTitle } from '../daemon-archives/verify.mjs';
import { api, repository } from '../prerelease/verify.mjs';
import { positiveId, verifyDesktopApproval, verifyInputRun } from './managed-input.mjs';
import { fileDigest, findArtifacts, openArtifact } from './runtime-artifacts.mjs';
import { activationReceipt, distributionWorkflow, verifyNativeReadiness,
  verifyPostCatalogAcceptance } from './native-acceptance.mjs';

export { distributionWorkflow };

const signingWorkflow = '.github/workflows/desktop-hosted-signing.yml';
const windowsWorkflow = '.github/workflows/desktop-windows-tester.yml';
const verifyWorkflow = '.github/workflows/verify-daemon-archives.yml';
const audiences = ['desktop-catalog', 'desktop-publication'];
const maxZip = 3 * 1024 ** 3;
const maxFile = 1024 ** 3;
const hashPattern = /^[a-f0-9]{64}$/;
const fileName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
const macTargets = ['darwin-arm64', 'darwin-x64'];

function notes(value) {
  assert(typeof value === 'string' && value.trim() && Buffer.byteLength(value) <= 16_384 &&
    !value.includes('PRIVATE KEY---'), 'Supply reviewed Markdown notes for both channels');
  return value;
}

export function readPlan(raw) {
  assert(typeof raw === 'string' && Buffer.byteLength(raw) <= 48_000, 'Missing or oversized release plan');
  const plan = JSON.parse(raw);
  assert.deepEqual(Object.keys(plan).sort(), [
    'archiveVerificationRun', 'compatibility', 'installerDigests', 'keysSha256', 'macNotes', 'nativeReadinessRun', 'prereleaseRun',
    'previousSha256', 'signingRun', 'windowsNotes', 'windowsRun',
  ]);
  for (const key of ['archiveVerificationRun', 'nativeReadinessRun', 'signingRun', 'prereleaseRun', 'windowsRun']) positiveId(plan[key]);
  for (const key of ['keysSha256', 'previousSha256']) assert.match(plan[key], hashPattern);
  assert.deepEqual(Object.keys(plan.compatibility).sort(), ['clientProtocols', 'features', 'serverProtocols']);
  notes(plan.macNotes);
  notes(plan.windowsNotes);
  assert.deepEqual(Object.keys(plan.installerDigests).sort(), ['mac', 'windows']);
  for (const digest of Object.values(plan.installerDigests)) assert.match(digest, /^sha256:[a-f0-9]{64}$/);
  return plan;
}

export function trustedKeys(raw, expected) {
  assert(typeof raw === 'string' && Buffer.byteLength(raw) <= limit, 'Supply the reviewed public key map');
  const keys = JSON.parse(raw);
  assert(keys && typeof keys === 'object' && !Array.isArray(keys) && Object.keys(keys).length > 0);
  const sorted = Object.fromEntries(Object.entries(keys).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  for (const [id, key] of Object.entries(sorted))
    assert(/^[A-Za-z0-9_.-]{1,100}$/.test(id) && typeof key === 'string' && key.startsWith('-----BEGIN PUBLIC KEY-----\n') &&
      createPublicKey(key).asymmetricKeyType === 'ed25519', 'Only public Ed25519 PEMs are allowed');
  assert.equal(sha256(JSON.stringify(sorted)), expected, 'Catalog trust differs from the reviewed public keys');
  return sorted;
}

export function requireDistributionRun(source, env, workflow = distributionWorkflow) {
  const ref = 'refs/heads/main';
  assert(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Linux' &&
    env.GITHUB_REPOSITORY === repository && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REF === ref && env.GITHUB_SHA === source.commit && env.RELEASE_COMMIT === source.commit &&
    env.GITHUB_WORKFLOW_SHA === source.commit && env.GITHUB_WORKFLOW_REF === `${repository}/${workflow}@${ref}` &&
    env.GITHUB_RUN_ATTEMPT === '1', 'Use a fresh Desktop hosted distribution dispatch on exact current main');
}

export function requireOwnerApproval(get, run, environment, owner) {
  const native = /^desktop-native-(?:readiness|fresh|upgrade)-(?:macos-(?:arm64|x64)|windows-x64)$/.test(environment);
  assert((audiences.includes(environment) || native) && /^[a-zA-Z0-9-]+$/.test(owner ?? ''),
    'Set the release owner and protected environments');
  const policy = get(`environments/${environment}`);
  const reviewers = policy.protection_rules?.find(rule => rule.type === 'required_reviewers')?.reviewers;
  const reviewer = reviewers?.[0];
  assert(reviewers?.length === 1 && reviewer?.type === 'User' && reviewer.reviewer?.login === owner &&
    Number.isSafeInteger(reviewer.reviewer.id) && reviewer.reviewer.id > 0,
  `Configure ${environment} with the release owner as sole reviewer`);
  const branches = get(`environments/${environment}/deployment-branch-policies`);
  assert(policy.deployment_branch_policy?.custom_branch_policies && branches.total_count === 1 && branches.branch_policies[0]?.name === 'main' &&
    branches.branch_policies[0]?.type === 'branch', `Restrict ${environment} to main only`);
  if (run === undefined) return;
  // GitHub exposes the review record here. Disabling admin bypass is a separate environment setting.
  const latest = get(`actions/runs/${positiveId(run)}/approvals`)
    .find(review => review.environments?.some(item => item.id === policy.id && item.name === environment));
  assert(latest?.state === 'approved' && latest.user?.login === owner && latest.user.id === reviewer.reviewer.id,
    `The release owner must approve ${environment}`);
}

export function locateInputs(get, source, plan) {
  const id = positiveId(plan.signingRun);
  const run = verifyInputRun(get(`actions/runs/${id}`), id, source, signingWorkflow);
  const suffix = `-${id}-${run.attempt}`;
  const [mac] = findArtifacts(get, run, source, ['desktop-signed-installers' + suffix], maxZip);
  // The R2 staging bundle can carry four archives, including the source tarball.
  const [runtime] = findArtifacts(get, run, source, ['desktop-runtime-release' + suffix], 4 * maxFile);
  const windowsId = positiveId(plan.windowsRun);
  const windowsRun = verifyInputRun(get(`actions/runs/${windowsId}`), windowsId, source, windowsWorkflow);
  const windowsSuffix = `-${windowsId}-${windowsRun.attempt}`;
  const [windows, evidence] = findArtifacts(get, windowsRun, source, [
    'desktop-windows-tester-assets' + windowsSuffix, 'desktop-windows-tester-evidence' + windowsSuffix,
  ], maxZip);
  assert.equal(mac.digest, plan.installerDigests.mac, 'Mac assets differ from the reviewed installer digest');
  assert.equal(windows.digest, plan.installerDigests.windows, 'Windows assets differ from the reviewed installer digest');
  return { run, mac, runtime, windows, evidence };
}

export function verifyPublicEvidence(get, source, id, release, { originalAttempt = false } = {}) {
  const runId = positiveId(id);
  const run = get(`actions/runs/${runId}`);
  assert(run.id === runId && run.path === verifyWorkflow && run.head_branch === 'dev' && run.event === 'workflow_dispatch' &&
    run.repository?.full_name === repository && run.head_repository?.full_name === repository &&
    run.repository.id === run.head_repository.id && /^[a-f0-9]{40}$/.test(run.head_sha) &&
    run.status === 'completed' && run.conclusion === 'success' && run.display_title === runTitle(release.version, release.runtimeArchives),
  'Require a successful public SHA-512 verifier run for the exact runtime matrix');
  for (const file of [verifyWorkflow, 'scripts/daemon-archives/verify.mjs', 'scripts/daemon-archives/plan.mjs']) {
    const expected = get(`contents/${file}?ref=${source.commit}`).sha;
    assert(/^[a-f0-9]{40}$/.test(expected) && get(`contents/${file}?ref=${run.head_sha}`).sha === expected,
      'Public verifier source differs from the promoted release');
  }
  const attempt = positiveId(run.run_attempt);
  if (originalAttempt) assert.equal(attempt, 1, 'Require the original public SHA-512 verification attempt');
  const { jobs } = get(`actions/runs/${runId}/attempts/${attempt}/jobs`);
  assert(jobs.some(job => job.name === 'SHA-512 of the public files' && job.conclusion === 'success' &&
    job.run_attempt === attempt && job.labels?.includes('ubuntu-latest')), 'Public SHA-512 job is missing or did not pass');
}

export function verifyWindowsEvidence(staging, receipt, smoke, source, plan, artifacts) {
  assert.deepEqual(staging.source, source, 'Windows installer came from another source');
  assert.deepEqual(staging.signingRun, artifacts.run, 'Windows installer used another signing attempt');
  assert.deepEqual(staging.runtimeReleaseArtifact, artifacts.runtime, 'Windows installer bundled a different runtime matrix');
  assert(staging.prereleaseRunId === positiveId(plan.prereleaseRun) && staging.catalogTrustSha256 === plan.keysSha256 &&
    staging.installedSignedOut === true && hashPattern.test(staging.manifestSha256) &&
    staging.manifestSha256 === receipt.daemonSetupSha256 && smoke.platform === 'win32' && smoke.arch === 'x64' &&
    smoke.signInGate === true && smoke.connection?.auth === 'signed-out', 'Require native Windows evidence for this installed payload');
}

function installerEntries(entries) {
  assert(entries.length <= 20 && new Set(entries).size === entries.length && entries.every(path =>
    path === 'checked.json' || /^(assets|receipts)\/[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(path)),
  'Unexpected installer ZIP entries');
  return entries;
}

export async function withArtifact(root, label, artifact, entries, inspect) {
  const zip = join(root, label + '.zip');
  try { return await inspect(await openArtifact(artifact, zip, entries)); }
  finally { await rm(zip, { force: true }); }
}

export async function installers({ root, source, artifacts, windows, plan }) {
  const { candidate, smallFile } = await import('./candidate.mjs');
  const { verifyHandoff } = await import('./publish.mjs');
  const dir = join(root, windows ? 'windows' : 'mac');
  const assets = join(dir, 'assets'), receipts = join(dir, 'receipts');
  await mkdir(assets, { recursive: true, mode: 0o700 });
  await mkdir(receipts, { mode: 0o700 });
  const manifest = windows ? `tester-${source.version}.json` : 'downloads.json';
  const sums = windows ? `SHA512SUMS-${source.version}` : 'SHA512SUMS';
  const paths = (windows ? ['win32-x64'] : macTargets).map(target => join(receipts, target + '.json'));
  const macReceipts = macTargets.map(target => `receipts/${target}.json`);
  const metadata = windows ? [] : ['checked.json', ...macReceipts];
  if (windows) await withArtifact(root, 'windows-evidence', artifacts.evidence,
    ['checked.json', 'evidence/artifact.json', 'evidence/staging.json', 'evidence/smoke/result.json'], async reader => {
      const receipt = reader.json('evidence/artifact.json');
      verifyWindowsEvidence(reader.json('evidence/staging.json'), receipt, reader.json('evidence/smoke/result.json'), source, plan, artifacts);
      await writeFile(paths[0], JSON.stringify(receipt), { flag: 'wx' });
      await writeFile(join(dir, 'checked.json'), reader.text('checked.json'), { flag: 'wx' });
    });
  const prefix = windows ? '' : 'assets/';
  let listed;
  await withArtifact(root, windows ? 'windows' : 'mac', windows ? artifacts.windows : artifacts.mac, entries => {
    if (windows) assert(entries.length <= 12 && entries.every(name => fileName.test(name)), 'Unexpected Windows installer ZIP entries');
    listed = windows ? entries : installerEntries(entries);
    return listed;
  }, async reader => {
    const parsed = reader.json(prefix + manifest);
    assert(Array.isArray(parsed.assets) && parsed.assets.length > 0 && parsed.assets.length <= 12, 'Invalid public asset list');
    for (const { name, size } of parsed.assets)
      assert(fileName.test(name) && Number.isSafeInteger(size) && size > 0 && size <= maxFile, 'Unsafe installer asset name or size');
    assert.deepEqual([...listed].sort(), [
      ...metadata, ...[manifest, sums, ...parsed.assets.map(asset => asset.name)].map(name => prefix + name),
    ].sort(), 'Installer artifact inventory differs from the release manifest');
    if (!windows) {
      await writeFile(join(dir, 'checked.json'), reader.text('checked.json'), { flag: 'wx' });
      for (const [index, path] of paths.entries()) await writeFile(path, reader.text(macReceipts[index]), { flag: 'wx' });
    }
    for (const name of [manifest, sums])
      await writeFile(join(assets, name), reader.text(prefix + name), { flag: 'wx' });
    for (const { name, size } of parsed.assets) await reader.extract(prefix + name, join(assets, name), size);
  });
  const checked = await candidate({ directory: assets, receipts: paths, windows, ...source });
  verifyHandoff(JSON.parse(await smallFile(join(dir, 'checked.json'))), checked, source, positiveId(plan.prereleaseRun));
  if (windows) assert(checked.files.some(file => file.name === `Lucidity-Build-${source.version}-windows-x64.exe`),
    'Website requires the Lucidity Build tester filename');
  return { assets, paths, checked };
}

async function runtimeFiles(root, source, artifact, schema, extract) {
  const names = ['source', ...PLATFORMS].map(target => `lucidity-${source.daemon}-${target}.tgz`);
  return withArtifact(root, 'runtime', artifact, ['release.json', 'artifacts.json', ...names], async reader => {
    const release = schema.parse(reader.json('release.json'));
    assert.equal(release.version, source.daemon);
    assert.deepEqual([...release.platforms].sort(), [...PLATFORMS].sort(), 'Runtime platforms differ');
    assert.deepEqual(Object.keys(release.runtimeArchives ?? {}).sort(), [...PLATFORMS].sort(), 'Require all three public runtimes');
    const paths = {};
    if (extract) {
      for (const [index, target] of ['source', ...PLATFORMS].entries()) {
        const entry = target === 'source' ? release : release.runtimeArchives[target];
        assert(entry.bytes <= maxFile, 'Oversized runtime archive');
        const path = join(root, names[index]);
        await reader.extract(names[index], path, entry.bytes);
        assert.equal('sha512-' + await fileDigest(path, 'sha512', 'base64', entry.bytes), entry.integrity,
          `Staged runtime bytes differ for ${target}`);
        paths[target === 'source' ? release.version : `${release.version}:${target}`] = path;
      }
    }
    return { release, paths };
  });
}

export function extendCatalog(previous, release, compatibility, clients, now = Date.now()) {
  assert.equal(previous.schema, 2);
  assert.equal(previous.channel, 'internal');
  assert.equal(previous.distributionPaused, false, 'Distribution is paused');
  const existing = previous.daemons.find(daemon => daemon.artifact.version === release.version);
  const declaration = { artifact: release, ...compatibility };
  if (existing) assert.deepEqual(existing, declaration, 'Daemon version already has another declaration');
  const next = structuredClone(previous);
  if (!existing) next.daemons.push(declaration);
  for (const { releaseId, platform, version, protocols } of clients) {
    const entry = next.clients.find(client => client.id === releaseId);
    const generation = entry?.generation ?? 1 + Math.max(0, ...next.clients.filter(client => client.platform === platform).map(client => client.generation));
    const expected = { id: releaseId, generation, platform, appVersion: version, protocols,
      minimumDaemon: release.version, recommendedDaemon: release.version, supported: true };
    if (entry) assert.deepEqual(entry, expected, 'Client already has another declaration or was retired');
    else next.clients.push(expected);
  }
  if (next.clients.length === previous.clients.length && existing && Date.parse(previous.expiresAt) > now) return previous;
  next.sequence++;
  next.issuedAt = new Date(now).toISOString();
  next.expiresAt = new Date(now + 30 * 86400_000).toISOString();
  assertAppendOnly(previous, next);
  return next;
}

export async function readCatalogs(get = fetch) {
  const feeds = await Promise.all(['build', 'my'].map(async domain => {
    const response = await get(`https://api.lucidity.${domain}/computer-releases/catalogs/internal.json`, {
      redirect: 'error', signal: AbortSignal.timeout(30_000), cache: 'no-store',
    });
    assert.equal(response.status, 200, `Internal catalog unavailable on api.lucidity.${domain}`);
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.length;
      assert(size <= limit, 'Public catalog exceeds size limit');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }));
  assert.equal(feeds[0], feeds[1], 'Public catalogs disagree');
  return feeds[0];
}

function historicCatalog(raw, keys, verify) {
  const payload = JSON.parse(Buffer.from(JSON.parse(raw).payload, 'base64').toString('utf8'));
  return verify(raw, { keys, channel: 'internal', now: Date.parse(payload.issuedAt) }).manifest;
}

function probeOrigin(host) {
  return new Promise(resolve => {
    const socket = connect({ host, port: 22, family: 4 });
    function done(ready) {
      socket.destroy();
      resolve(ready);
    }
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(2000, () => done(false));
  });
}

export async function waitForCatalogOrigin(origin, { get = fetch, probe = probeOrigin, wait = pause, log = console.log } = {}) {
  const response = await get('https://api.ipify.org', { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  assert(response.ok, 'Could not determine the catalog runner IPv4 address');
  const [cidr] = sshRule((await response.text()).trim()).sources.addresses;
  log(`Catalog origin SSH access: ${cidr} on TCP 22. Use the temporary ingress procedure in the runbook.`);
  const host = origin.split('@')[1];
  for (let attempt = 0; attempt < 30; attempt++) {
    if (attempt) await wait(8000);
    if (await probe(host)) return;
  }
  throw Error('Catalog origin SSH is unreachable. Check the temporary runner firewall rule.');
}

export async function activateOrigin(root, expected, raw, env, checkRelease) {
  const { DESKTOP_CATALOG_ORIGIN: origin, DESKTOP_CATALOG_KNOWN_HOSTS: hosts, DESKTOP_CATALOG_SSH_KEY: secret } = env;
  assert(/^[a-z_][a-z0-9_-]*@[a-z0-9][a-z0-9.-]+$/.test(origin ?? '') && hosts?.trim() && secret?.trim(),
    'Configure the restricted catalog origin credential and pinned host key');
  const hostKeys = join(root, 'known_hosts'), identity = join(root, 'origin_key');
  try {
    await waitForCatalogOrigin(origin);
    checkRelease();
    await writeFile(hostKeys, hosts.trim() + '\n', { flag: 'wx', mode: 0o600 });
    await writeFile(identity, secret.trim() + '\n', { flag: 'wx', mode: 0o600 });
    const result = execFileSync('ssh', ['-4', '-F', '/dev/null', '-T', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
      '-o', 'StrictHostKeyChecking=yes', '-o', 'GlobalKnownHostsFile=/dev/null', '-o', `UserKnownHostsFile=${hostKeys}`,
      '-o', 'ConnectTimeout=20', '-i', identity, origin], {
      input: JSON.stringify({ expected, raw }), encoding: 'utf8', timeout: 60_000,
    });
    assert.equal(result.trim(), sha256(raw), 'Origin did not confirm the exact signed catalog');
  } finally {
    await rm(identity, { force: true });
    console.log('Catalog origin SSH step finished. Remove any temporary runner firewall rule.');
  }
}

async function main(mode, env) {
  assert(['preflight', 'activate', 'publish'].includes(mode), 'Choose a hosted distribution stage');
  assert.equal(env.GITHUB_JOB, mode === 'activate' ? 'catalog' : mode, 'Run the matching hosted distribution job');
  const publication = env.RELEASE_PHASE === 'publish';
  assert(env.RELEASE_PHASE === 'catalog' || publication, 'Choose catalog or publication');
  assert(mode === 'preflight' || (publication ? mode === 'publish' : mode === 'activate'), 'Run the matching release phase');
  if (publication) {
    positiveId(env.CATALOG_RUN_ID);
    positiveId(env.NATIVE_ACCEPTANCE_RUN_ID);
  } else assert(!env.CATALOG_RUN_ID && !env.NATIVE_ACCEPTANCE_RUN_ID, 'Catalog activation takes no post-catalog run IDs');
  const source = checkout();
  requireDistributionRun(source, env);
  const plan = readPlan(env.RELEASE_PLAN);
  const guard = () => {
    assert.deepEqual(checkout(), source, 'Release checkout changed');
    requireMain(source);
    verifyDesktopApproval(source, positiveId(plan.prereleaseRun));
  };
  guard();
  const keys = trustedKeys(env.DESKTOP_CATALOG_PUBLIC_KEYS, plan.keysSha256);
  if (mode === 'preflight') for (const environment of audiences)
    requireOwnerApproval(api, undefined, environment, env.DESKTOP_RELEASE_OWNER);
  else requireOwnerApproval(api, env.GITHUB_RUN_ID, audiences[mode === 'activate' ? 0 : 1], env.DESKTOP_RELEASE_OWNER);

  const artifacts = locateInputs(api, source, plan);
  if (mode !== 'preflight') assert.deepEqual(artifacts, JSON.parse(env.CHECKED_ARTIFACTS), 'Staged artifacts changed after preflight');
  const { DaemonReleaseSchema, ReleaseCatalogSchema, catalogDaemonSupported } = await import('../../packages/shared/dist/index.js');
  const { verifyReleaseManifest } = await import('../../apps/daemon/dist/updates/releases.js');
  const { signReleaseCatalog } = await import('../../apps/daemon/dist/updates/signCatalog.js');
  const { checkCatalog, tester } = await import('./candidate.mjs');
  const root = await mkdtemp(join(env.RUNNER_TEMP, 'desktop-distribution-'));
  try {
    const readProof = (artifact, filename) => withArtifact(root, 'gate', artifact, [filename], reader => reader.json(filename));
    const verifyBaseline = async (runId, before) => {
      const { verifyWindowsBaseline } = await import('./native-windows-baseline.mjs');
      return verifyWindowsBaseline({ get: api, readProof, source, runId, before,
        prereleaseRun: plan.prereleaseRun, keysSha256: plan.keysSha256 });
    };
    const verifyWindowsApproval = id => requireOwnerApproval(api, id, 'desktop-native-readiness-windows-x64', env.DESKTOP_RELEASE_OWNER);
    const raw = await readCatalogs();
    const current = historicCatalog(raw, keys, verifyReleaseManifest);
    if (publication) {
      verifyReleaseManifest(raw, { keys, channel: 'internal' });
    } else assert.equal(sha256(raw), plan.previousSha256, 'Public catalog changed since release review');
    let readinessSha256;
    if (!publication) {
      const readiness = await verifyNativeReadiness({ get: api, readProof, source, predecessor: plan.previousSha256,
        readinessRunId: plan.nativeReadinessRun, verifyBaseline, verifyWindowsApproval });
      readinessSha256 = sha256(JSON.stringify(readiness));
      if (mode === 'activate') assert.equal(readinessSha256, env.CHECKED_READINESS_SHA256, 'Native readiness changed after catalog preflight');
    }
    let bundles;
    let clients;
    if (mode !== 'activate') {
      const base = { root, source, artifacts, plan };
      bundles = [await installers({ ...base, windows: false }), await installers({ ...base, windows: true })];
      clients = bundles.flatMap(bundle => bundle.checked.clients);
    } else clients = JSON.parse(env.CHECKED_CLIENTS);

    if (publication) {
      const catalogSha256 = sha256(raw);
      const evidence = await verifyPostCatalogAcceptance({
        get: api, source, plan, artifacts, clients, catalogSha256, catalogRunId: env.CATALOG_RUN_ID,
        acceptanceRunId: env.NATIVE_ACCEPTANCE_RUN_ID,
        verifyCatalogApproval: id => requireOwnerApproval(api, id, 'desktop-catalog', env.DESKTOP_RELEASE_OWNER),
        readProof, verifyBaseline, verifyWindowsApproval,
      });
      checkCatalog(current, clients, source.daemon);
      assert(catalogDaemonSupported(current, source.daemon), 'Catalog does not support this daemon');
      const evidenceSha256 = sha256(JSON.stringify({ catalogSha256, evidence }));
      guard();
      if (mode === 'preflight') {
        await appendFile(env.GITHUB_OUTPUT, `artifacts=${JSON.stringify(artifacts)}\nevidence_sha256=${evidenceSha256}\n`);
        await appendFile(env.GITHUB_STEP_SUMMARY, [
          '## Verified post-catalog native acceptance', '',
          `- Candidate: \`${source.commit}\` (${source.tree})`,
          `- Active catalog SHA-256: \`${catalogSha256}\``,
          `- [Catalog approval and receipt](https://github.com/${repository}/actions/runs/${env.CATALOG_RUN_ID}): \`${evidence.catalog.digest}\``,
          `- [Hosted acceptance](https://github.com/${repository}/actions/runs/${env.NATIVE_ACCEPTANCE_RUN_ID})`,
          ...evidence.native.map(item => `- ${item.name}: \`${item.digest}\``), '',
        ].join('\n'));
        return;
      }
      assert.equal(evidenceSha256, env.CHECKED_EVIDENCE_SHA256, 'Native evidence changed after publication preflight');
      const keysPath = join(root, 'keys.json');
      await writeFile(keysPath, JSON.stringify(keys), { flag: 'wx' });
      const commands = [];
      for (const [index, bundle] of bundles.entries()) {
        const channel = index ? tester : 'mac-only';
        const notesPath = join(root, channel + '.md');
        await writeFile(notesPath, index ? plan.windowsNotes : plan.macNotes, { flag: 'wx' });
        commands.push([channel, bundle.assets, notesPath, keysPath, ...bundle.paths]);
      }
      const publish = (args, apply = false) => execFileSync(process.execPath,
        ['scripts/desktop-release/publish.mjs', ...args, ...(apply ? ['--publish'] : [])], {
          stdio: 'inherit', env: { ...env, PRERELEASE_RUN_ID: String(plan.prereleaseRun),
            DESKTOP_EXPECTED_CATALOG_SHA256: catalogSha256,
            DESKTOP_WINDOWS_FEED_BACKUP: join(env.RUNNER_TEMP, 'desktop-windows-feed-backup') },
        });
      for (const args of commands) publish(args);
      for (const args of commands) publish(args, true);
      return;
    }

    const { release, paths } = await runtimeFiles(root, source, artifacts.runtime, DaemonReleaseSchema, mode === 'activate');
    verifyPublicEvidence(api, source, plan.archiveVerificationRun, release);
    const next = ReleaseCatalogSchema.parse(extendCatalog(current, release, plan.compatibility, clients));
    checkCatalog(next, clients, source.daemon);
    assert(catalogDaemonSupported(next, source.daemon), 'The candidate daemon is below the catalog floor or incompatible with the server');
    if (mode === 'preflight') {
      guard();
      await appendFile(env.GITHUB_OUTPUT, `artifacts=${JSON.stringify(artifacts)}\nclients=${JSON.stringify(clients)}\nreadiness_sha256=${readinessSha256}\n`);
      await appendFile(env.GITHUB_STEP_SUMMARY, [
        '## Desktop distribution preflight', '', `- Source: \`${source.commit}\` (tree \`${source.tree}\`)`,
        `- Desktop ${source.version}, daemon ${release.version}, Prerelease run ${plan.prereleaseRun}`,
        `- Native release IDs: ${clients.map(client => client.releaseId).join(', ')}`,
        `- Verified artifact ZIP digests: ${[artifacts.mac, artifacts.windows, artifacts.runtime].map(item => item.digest).join(', ')}`,
        `- Complete public runtime SHA-512 for ${PLATFORMS.join(', ')}: [verifier run](https://github.com/${repository}/actions/runs/${plan.archiveVerificationRun})`,
        `- [Authenticated hosted readiness](https://github.com/${repository}/actions/runs/${plan.nativeReadinessRun}): \`${readinessSha256}\``,
        '- Native pairing, upgrade and retention must pass after activation and before publication approval.',
        `- Reviewed catalog predecessor: \`${plan.previousSha256}\`, sequence ${current.sequence} → ${next.sequence}`, '',
      ].join('\n'));
      return;
    }

    let signed = raw;
    if (next.sequence !== current.sequence) {
      assert(env.DESKTOP_CATALOG_SIGNING_KEY && env.DESKTOP_CATALOG_KEY_ID, 'Configure the catalog signing identity');
      signed = (await signReleaseCatalog(next, { keys, keyId: env.DESKTOP_CATALOG_KEY_ID,
        privateKey: env.DESKTOP_CATALOG_SIGNING_KEY, artifacts: paths, previous: raw })) + '\n';
      await activateOrigin(root, plan.previousSha256, signed, env, () => {
        guard();
        requireOwnerApproval(api, env.GITHUB_RUN_ID, 'desktop-catalog', env.DESKTOP_RELEASE_OWNER);
      });
    }
    assert.equal(await readCatalogs(), signed, 'The activated envelope is not live on both API hosts');
    verifyReleaseManifest(signed, { keys, channel: 'internal' });
    const receipt = activationReceipt({ source, plan, artifacts, run: positiveId(env.GITHUB_RUN_ID), catalogSha256: sha256(signed) });
    await writeFile(join(env.RUNNER_TEMP, 'catalog.json'), JSON.stringify(receipt) + '\n', { flag: 'wx' });
    await appendFile(env.GITHUB_STEP_SUMMARY, `Verified live internal catalog sequence ${next.sequence} on both API hosts (SHA-256 ${sha256(signed)}).\n`);
  } finally { await rm(root, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2], process.env).catch(error => { console.error(error.message); process.exitCode = 1; });
}
