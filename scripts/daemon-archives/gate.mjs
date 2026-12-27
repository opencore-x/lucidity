// Refuses a catalog that adds an R2-hosted agent whose complete public files have not
// passed the verify workflow. sign-update-catalog.mjs calls it before writing anything.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ORIGIN } from './plan.mjs';
import { runTitle } from './verify.mjs';

async function workflowRuns() {
  const { stdout } = await promisify(execFile)('gh', ['run', 'list', '--workflow', 'verify-daemon-archives.yml',
    '--branch', 'dev', '--event', 'workflow_dispatch', '--status', 'success', '--limit', '100', '--json', 'displayTitle,conclusion']);
  return JSON.parse(stdout);
}

export async function requireVerifiedArchives(catalog, previousEnvelope, listRuns = workflowRuns) {
  const published = new Set(previousEnvelope
    ? JSON.parse(Buffer.from(JSON.parse(previousEnvelope).payload, 'base64').toString('utf8')).daemons.map(daemon => daemon.artifact.version)
    : []);
  const added = catalog.daemons.map(daemon => daemon.artifact).filter(({ version, runtimeArchives = {} }) =>
    !published.has(version) && Object.values(runtimeArchives).some(artifact => artifact.archiveUrl.startsWith(`${ORIGIN}/`)));
  if (!added.length) return;
  const passed = new Set((await listRuns()).filter(run => run.conclusion === 'success').map(run => run.displayTitle));
  for (const { version, runtimeArchives } of added)
    assert(passed.has(runTitle(version, runtimeArchives)),
      `Agent ${version} has no passed "Verify daemon archives" run for these files. Publish them, run the command publish.mjs printed, then sign`);
}
