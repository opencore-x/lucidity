import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkout, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { positiveId, verifyDesktopApproval, verifyInputArtifact, verifyInputRun } from '../desktop-release/managed-input.mjs';
import { openArtifact } from '../desktop-release/runtime-artifacts.mjs';
import { api } from '../prerelease/verify.mjs';
import { archiveKey, archiveUrl, PLATFORMS } from './plan.mjs';
import { stageWindowsBaselineArchives } from './stage-windows-baseline.mjs';
import { archivesDigest } from './verify.mjs';

const signingWorkflow = '.github/workflows/desktop-hosted-signing.yml';
const maxRuntimeBytes = 1024 ** 3;
const maxBundleBytes = 4 * maxRuntimeBytes;

export async function stageHostedArchives({ main, signingRunId, artifactId, prereleaseRunId, directory }, {
  get = api, readCheckout = checkout, checkMain = requireMain, checkApproval = verifyDesktopApproval, download,
} = {}) {
  const source = readCheckout();
  assert(/^[0-9a-f]{40}$/.test(main) && main === source.commit, 'Pin the full main SHA matching the checkout');
  checkMain(source);
  checkApproval(source, positiveId(prereleaseRunId));
  const runId = positiveId(signingRunId);
  const id = positiveId(artifactId);
  const run = verifyInputRun(get(`actions/runs/${runId}`), runId, source, signingWorkflow);
  const name = `desktop-runtime-release-${runId}-${run.attempt}`;
  const artifact = get(`actions/artifacts/${id}`);
  verifyInputArtifact(artifact, id, run, source, name, maxBundleBytes);

  const version = source.daemon;
  const targets = PLATFORMS.map(platform => ({ platform, name: basename(archiveKey(version, platform)) }));
  const entries = ['release.json', 'artifacts.json', `lucidity-${version}-source.tgz`, ...targets.map(target => target.name)];
  assert(isAbsolute(directory), 'Supply an absolute staging directory');
  await mkdir(directory, { mode: 0o700 });
  try {
    const zip = join(directory, 'artifact.zip');
    const reader = await openArtifact({ id, digest: artifact.digest, size: artifact.size_in_bytes }, zip, entries, download);
    const release = reader.json('release.json');
    assert.equal(release.version, version, 'Runtime version differs from main');
    assert.deepEqual(release.platforms, PLATFORMS, 'Expected the Desktop runtime matrix');
    assert.deepEqual(Object.keys(release.runtimeArchives ?? {}).sort(), [...PLATFORMS].sort(),
      'Expected one declaration for every Desktop runtime');

    const runtimeArchives = {}, paths = {};
    for (const { platform, name: filename } of targets) {
      const { archiveUrl: url, bytes, integrity } = release.runtimeArchives[platform];
      assert.equal(url, archiveUrl(version, platform), 'Runtime archive has an unexpected public address');
      assert(Number.isSafeInteger(bytes) && bytes > 0 && bytes <= maxRuntimeBytes, 'Invalid runtime archive size');
      assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/, 'Invalid runtime archive integrity');
      const destination = join(directory, filename);
      await reader.extract(filename, destination, bytes);
      runtimeArchives[platform] = { archiveUrl: url, bytes, integrity };
      paths[`${version}:${platform}`] = destination;
    }
    await rm(zip);
    // The published artifact map contains absolute paths from the signing runner.
    // Build a new map exclusively from the expected local ZIP entries.
    await writeFile(join(directory, 'artifacts.json'), JSON.stringify(paths), { flag: 'wx', mode: 0o600 });
    await writeFile(join(directory, 'release.json'), JSON.stringify(release), { flag: 'wx', mode: 0o600 });
    assert.deepEqual(readCheckout(), source, 'Source changed during staging');
    checkMain(source);
    return { version, digest: archivesDigest(runtimeArchives), archives: JSON.stringify(runtimeArchives) };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export function stagePublicationArchives(input, services) {
  if (input.mode === 'windows-baseline') {
    assert(!input.signingRunId, 'Supply a baseline stage instead of a signing run');
    return stageWindowsBaselineArchives(input, services);
  }
  assert(input.mode === 'desktop', 'Unknown runtime publication mode');
  assert(!input.baselineRunId && !input.evidenceArtifactId, 'Baseline inputs require Windows baseline mode');
  return stageHostedArchives(input, services);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { MAIN_SHA, PUBLICATION_MODE, SIGNING_RUN_ID, BASELINE_RUN_ID, BASELINE_EVIDENCE_ARTIFACT_ID,
      RUNTIME_ARTIFACT_ID, PRERELEASE_RUN_ID, RUNNER_TEMP, GITHUB_OUTPUT } = process.env;
    assert(isAbsolute(RUNNER_TEMP ?? '') && isAbsolute(GITHUB_OUTPUT ?? ''), 'Expected GitHub Actions runner paths');
    const parent = await mkdtemp(join(RUNNER_TEMP, 'desktop-runtime-publication-'));
    const directory = join(parent, 'release');
    const metadata = await stagePublicationArchives({ main: MAIN_SHA ?? '', mode: PUBLICATION_MODE ?? 'desktop',
      signingRunId: SIGNING_RUN_ID, baselineRunId: BASELINE_RUN_ID, evidenceArtifactId: BASELINE_EVIDENCE_ARTIFACT_ID,
      artifactId: RUNTIME_ARTIFACT_ID, prereleaseRunId: PRERELEASE_RUN_ID, directory });
    for (const [name, value] of Object.entries({ ...metadata, directory }))
      await appendFile(GITHUB_OUTPUT, `${name}=${value}\n`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
