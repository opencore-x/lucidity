import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { affectedPackages, ciChangedFiles, isCiSelectionFile, workspaces } from './ci-scope.mjs';

// Reusable workflows that prerelease.yml calls, and the job each one feeds.
// A workflow outside this list is never run by the candidate checks.
export const PRERELEASE_WORKFLOWS = {
  'api-package.yml': 'api',
  'powersync.yml': 'sync',
  'mobile-sync-pilot.yml': 'pilot',
  'watch-capture.yml': 'watch',
  'code-keyboard.yml': 'keyboard',
  'desktop-package.yml': 'desktop',
};

const CLOSURE_JOBS = {
  '@lucidity/mobile': ['pilot', 'watch', 'keyboard'],
  '@lucidity/api': ['api', 'sync'],
  '@lucidity/desktop': ['desktop'],
};

export function releaseScope(files, packages) {
  const all = { verify: true, api: true, sync: true, pilot: true, watch: true, keyboard: true, desktop: true };
  if (files === null) return all;
  const scope = Object.fromEntries(Object.keys(all).map((key) => [key, key === 'verify']));
  for (const file of files) {
    if (/^(docs\/|\.claude\/|\.agents\/)/.test(file) || /(^|\/)(README|AGENTS|CLAUDE|CHANGELOG)\.md$/.test(file)) continue;
    if (isCiSelectionFile(file)) continue;
    // Server database code has no native consumers. Keep migration/API and
    // replication coverage; manifests and other shared packages still fail safe.
    if (/^packages\/db\/(src|drizzle)\//.test(file)) {
      scope.api = true;
      scope.sync = true;
      continue;
    }
    if (/^apps\/api\/assets\/website\//.test(file) ||
        /^apps\/api\/src\/routes\/(marketingPage|publicInformation)(\.test)?\.ts$/.test(file) ||
        file === 'apps/api/scripts/check-website.mjs') {
      scope.api = true;
      continue;
    }
    const workflow = /^\.github\/workflows\/([^/]+\.ya?ml)$/.exec(file);
    if (workflow) {
      const job = PRERELEASE_WORKFLOWS[workflow[1]];
      if (job) scope[job] = true;
      continue;
    }
    // Library source reaches only the apps that depend on it. Manifests, configs
    // and anything else under packages/ still fail safe to the full suite.
    if (/^packages\/[^/]+\/src\//.test(file)) {
      packages ??= workspaces();
      if (!packages.some((pkg) => file.startsWith(`${pkg.path}/`))) return all;
      const closure = affectedPackages([file], packages);
      for (const [name, jobs] of Object.entries(CLOSURE_JOBS)) {
        if (closure.includes(name)) for (const job of jobs) scope[job] = true;
      }
      continue;
    }
    if (/^(packages\/|\.github\/|scripts\/prerelease\/)/.test(file) || !/^(apps\/|infra\/|spikes\/)/.test(file)) return all;
    if (/^(apps\/api\/|infra\/api\/)/.test(file)) scope.api = true;
    if (/^(infra\/powersync\/|apps\/api\/)/.test(file)) scope.sync = true;
    if (/^(spikes\/mobile-sync\/|apps\/mobile\/lib\/local-sync\/|apps\/mobile\/lib\/request-timeout\.ts$)/.test(file)) scope.pilot = true;
    if (/^apps\/mobile\//.test(file)) scope.keyboard = true;
    if (/^apps\/desktop\//.test(file)) scope.desktop = true;
    if (/^apps\/mobile\/(watch|modules\/quick-capture)\//.test(file)) scope.watch = true;
    // Unknown infrastructure must receive the full candidate suite.
    if (/^infra\//.test(file) && !/^infra\/(api|powersync)\//.test(file)) return all;
  }
  return scope;
}

export function requireResults(scope, needs) {
  const jobs = ['verify', 'api', 'sync', 'pilot', 'watch', 'keyboard', 'desktop'];
  if (!scope || Object.keys(scope).length !== jobs.length || scope.verify !== true ||
      jobs.some((job) => typeof scope[job] !== 'boolean')) throw new Error('Incomplete candidate scope.');
  if (needs.plan?.result !== 'success') throw new Error('Candidate planning did not pass.');
  for (const [job, required] of Object.entries(scope)) {
    if (required && needs[job]?.result !== 'success') throw new Error(`Required ${job} checks did not pass.`);
    if (!required && !['success', 'skipped'].includes(needs[job]?.result)) throw new Error(`Unexpected ${job} result.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const pr = event.pull_request;
  if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
    if (pr?.base.ref !== 'main' || pr.draft) throw new Error('Mark the main candidate ready before prerelease checks.');
  } else if (process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || process.env.GITHUB_REF !== 'refs/heads/main') {
    throw new Error('Manual release verification must target main.');
  }
  const scope = releaseScope(pr ? ciChangedFiles(pr.base.sha, pr.head.sha) : null);
  const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
  appendFileSync(process.env.GITHUB_OUTPUT, Object.entries({ ...scope, scope: JSON.stringify(scope), tree })
    .map(([key, value]) => `${key}=${value}\n`).join(''));
}
