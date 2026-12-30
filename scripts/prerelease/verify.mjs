import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repository = 'opencore-x/lucidity';
export const root = fileURLToPath(new URL('../../', import.meta.url));
export const command = (exe, args) => execFileSync(exe, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
export const api = (path) => JSON.parse(command('gh', ['api', `repos/${repository}/${path}`]));

export function validateReceipt(receipt, run, expected) {
  if (run.status !== 'completed' || run.conclusion !== 'success' ||
      run.path !== '.github/workflows/prerelease.yml' ||
      !['pull_request', 'workflow_dispatch'].includes(run.event) ||
      run.repository?.full_name !== repository || run.head_repository?.full_name !== repository) {
    throw new Error('Run is not a successful repository prerelease workflow.');
  }
  if (run.event === 'workflow_dispatch' && run.head_branch !== 'main') throw new Error('Manual approval must run on main.');
  if (receipt.schema !== 1 || receipt.repository !== repository || receipt.approved !== true ||
      receipt.runId !== run.id || receipt.attempt !== run.run_attempt ||
      !/^[a-f0-9]{40}$/.test(receipt.commit) || receipt.tree !== expected.tree ||
      receipt.head !== run.head_sha) throw new Error('Receipt does not match this run and source tree.');
  if (expected.pr && (receipt.pr !== expected.pr || receipt.head !== expected.head || receipt.base !== expected.base)) {
    throw new Error('Candidate base or head changed after verification.');
  }
  if (expected.kind === 'api' && receipt.scope?.api !== true) throw new Error('Receipt lacks API packaging.');
  if (expected.kind === 'desktop' && receipt.scope?.desktop !== true) throw new Error('Receipt lacks desktop packaging.');
  return receipt;
}

export function findApproval(expected, { get = api, runCommand = command, runId = process.env.PRERELEASE_RUN_ID } = {}) {
  const pinned = runId;
  if (pinned && !/^\d+$/.test(pinned)) throw new Error('PRERELEASE_RUN_ID must be numeric.');
  const runs = pinned ? [get(`actions/runs/${pinned}`)] :
    get('actions/workflows/prerelease.yml/runs?status=success&per_page=30').workflow_runs;
  for (const run of runs) {
    if (run.status !== 'completed' || run.conclusion !== 'success') continue;
    const artifacts = get(`actions/runs/${run.id}/artifacts?per_page=100`).artifacts;
    if (!artifacts.some((artifact) => artifact.name === 'prerelease-receipt' && !artifact.expired)) continue;
    const directory = mkdtempSync(join(tmpdir(), 'lucidity-prerelease-'));
    try {
      runCommand('gh', ['run', 'download', String(run.id), '--repo', repository, '--name', 'prerelease-receipt', '--dir', directory]);
      const receipt = JSON.parse(readFileSync(join(directory, 'prerelease-receipt.json'), 'utf8'));
      try { return validateReceipt(receipt, run, expected); } catch (error) {
        if (pinned) throw error;
      }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  }
  throw new Error('No passing prerelease receipt matches this source. Run Prerelease on the ready main PR (or main for a release retry).');
}

export function assertRelease(kind, { runCommand = command, get = api, approve = findApproval } = {}) {
  if (!['api', 'mobile', 'desktop'].includes(kind)) throw new Error('Choose api, mobile or desktop release verification.');
  if (runCommand('git', ['status', '--porcelain', '--untracked-files=normal'])) throw new Error('Release requires a clean checkout, including untracked source.');
  const commit = runCommand('git', ['rev-parse', 'HEAD']);
  const tree = runCommand('git', ['rev-parse', 'HEAD^{tree}']);
  const main = get('git/ref/heads/main').object.sha;
  if (commit !== main) throw new Error('Release from the current main commit. Promote the candidate first.');
  return approve({ kind, tree });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(assertRelease(process.argv[2]))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
