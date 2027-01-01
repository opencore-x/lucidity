import assert from 'node:assert/strict';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { checkout, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { sha256 } from '../../infra/daemon-updates/activate-internal-catalog.mjs';
import { api } from '../prerelease/verify.mjs';
import { distributionWorkflow, installers, locateStagedInputs, readCatalogs, requireOwnerApproval,
  trustedKeys, withArtifact } from './hosted-distribution.mjs';
import { positiveId, verifyDesktopApproval, verifyInputRun } from './managed-input.mjs';
import { fileDigest, findArtifacts } from './runtime-artifacts.mjs';

const targets = {
  'macos-arm64': 'darwin-arm64',
  'macos-x64': 'darwin-x64',
  'windows-x64': 'win32-x64',
};
const feed = 'https://api.lucidity.my/computer-releases/catalogs/internal.json';

export function activationReceipt({ source, plan, artifacts, run, catalogSha256 }) {
  return { schema: 1, source, run, planSha256: sha256(JSON.stringify(plan)), catalogSha256,
    macDigest: artifacts.mac.digest, windowsDigest: artifacts.windows.digest, runtimeDigest: artifacts.runtime.digest };
}

export async function verifyAcceptanceInstaller({ assets, checked }, target) {
  assert(Object.hasOwn(targets, target), 'Unknown native acceptance target');
  const client = checked.clients.find(item => item.platform + '-' + item.arch === target);
  assert(client, 'No staged installer for this native target');
  const extension = client.platform === 'windows' ? '.exe' : '.dmg';
  const installers = client.files.filter(file => file.path.endsWith(extension));
  assert.equal(installers.length, 1, 'Expected one staged native installer');
  const [installer] = installers;
  assert(/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(installer.path), 'Unsafe native installer filename');
  const file = checked.files.find(file => file.name === installer.path);
  const path = join(assets, installer.path);
  assert(file && (await lstat(path)).isFile(), 'Expected a regular staged native installer');
  assert.equal(await fileDigest(path, 'sha512', 'base64', file.size), installer.sha512,
    'Native installer bytes differ from the staged receipt');
  return { path, installer, client };
}

export async function verifyInstalledDaemon({ resources, target, expectedSeal, release, keys }) {
  assert(Object.hasOwn(targets, target), 'Unknown native acceptance target');
  assert(isAbsolute(resources), 'Use the installed app resource directory');
  assert.match(expectedSeal, /^[a-f0-9]{64}$/, 'Missing reviewed daemon setup seal');
  const { DesktopDaemonSetup } = await import('../../apps/desktop/src/daemonSetup.ts');
  const setup = new DesktopDaemonSetup({ payload: join(resources, 'daemon-setup'), retained: '', managed: '',
    target: targets[target], apiUrl: 'https://api.lucidity.build',
    view: () => ({ auth: 'signed-out', connected: false, presence: null }) });
  const { manifest, id } = await setup.verifyPayload('archive');
  assert.equal(id, expectedSeal, 'Installed daemon setup seal differs from the staged receipt');
  assert.equal(manifest.bootstrap.channel, 'internal');
  assert.equal(manifest.bootstrap.feedUrl, feed);
  assert.deepEqual(manifest.bootstrap.keys, keys, 'Installed catalog trust differs from the reviewed key map');
  assert.deepEqual(manifest.bootstrap.release, release, 'Installed daemon declaration differs from the active catalog');
  return id;
}

// The caller runs the native observations inside inspect and waits for the
// final catalog readback before using its result. This module emits no proof.
export async function withNativeAcceptanceInputs({
  directory, source, target, plan, catalogRun, catalogSha256, publicKeys, releaseOwner,
}, inspect) {
  assert(isAbsolute(directory), 'Use a private absolute scratch directory');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'Use a GitHub-hosted native runner');
  assert(Object.hasOwn(targets, target) && targets[target] === `${process.platform}-${process.arch}`,
    'Use the matching native runner and Node architecture');
  assert.match(catalogSha256, /^[a-f0-9]{64}$/);
  const requireCurrent = () => {
    assert.deepEqual(checkout(), source, 'Checkout differs from the reviewed candidate');
    requireMain(source);
  };
  requireCurrent();
  verifyDesktopApproval(source, positiveId(plan.prereleaseRun));
  const artifacts = locateStagedInputs(api, source, plan);
  assert.equal(artifacts.mac.digest, plan.installerDigests.mac, 'Mac ZIP differs from the reviewed plan');
  assert.equal(artifacts.windows.digest, plan.installerDigests.windows, 'Windows ZIP differs from the reviewed plan');

  const run = positiveId(catalogRun);
  const activation = verifyInputRun(api(`actions/runs/${run}`), run, source, distributionWorkflow);
  assert.equal(activation.attempt, 1, 'Require the original catalog activation attempt');
  requireOwnerApproval(api, run, 'desktop-catalog', releaseOwner);
  const [proof] = findArtifacts(api, activation, source, [`desktop-catalog-${run}-1`], 128 * 1024);
  const expected = activationReceipt({ source, plan, artifacts, run, catalogSha256 });
  const keys = trustedKeys(publicKeys, plan.keysSha256);
  const scratch = await mkdtemp(join(directory, 'desktop-acceptance-'));
  try {
    await withArtifact(scratch, 'catalog', proof, ['catalog.json'], reader => {
      assert.deepEqual(reader.json('catalog.json'), expected, 'Catalog activation differs from the reviewed candidate');
    });
    const windows = target === 'windows-x64';
    const staged = await installers({ root: scratch, source, artifacts, windows, plan });
    const input = await verifyAcceptanceInstaller(staged, target);
    const { checkCatalog } = await import('./candidate.mjs');
    const { verifyReleaseManifest } = await import('../../apps/daemon/dist/updates/releases.js');
    const { catalogDaemonSupported } = await import('../../packages/shared/dist/index.js');
    const readCatalog = async () => {
      const raw = await readCatalogs();
      assert.equal(sha256(raw), catalogSha256, 'The public catalog changed during native acceptance');
      const { manifest } = verifyReleaseManifest(raw, { keys, channel: 'internal' });
      checkCatalog(manifest, [input.client], source.daemon);
      assert(catalogDaemonSupported(manifest, source.daemon), 'The active catalog does not support the candidate daemon');
      return manifest.daemons.find(daemon => daemon.artifact.version === source.daemon).artifact;
    };
    const release = await readCatalog();
    requireCurrent();
    const result = await inspect({
      path: input.path, installer: input.installer, releaseId: input.client.releaseId,
      installerZipDigest: (windows ? artifacts.windows : artifacts.mac).digest,
      daemonSetupSha256: input.client.daemonSetupSha256,
      verifyInstalled: resources => verifyInstalledDaemon({
        resources, target, expectedSeal: input.client.daemonSetupSha256, release, keys,
      }),
    });
    await readCatalog();
    requireCurrent();
    return result;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
