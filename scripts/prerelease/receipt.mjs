import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { requireResults } from '../../.github/prerelease-policy.mjs';

const scope = JSON.parse(process.env.SCOPE_JSON);
requireResults(scope, JSON.parse(process.env.NEEDS_JSON));
const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
if (tree !== process.env.SOURCE_TREE) throw new Error('Candidate changed between planning and approval.');
writeFileSync('prerelease-receipt.json', JSON.stringify({
  schema: 1,
  repository: process.env.GITHUB_REPOSITORY,
  runId: Number(process.env.GITHUB_RUN_ID),
  attempt: Number(process.env.GITHUB_RUN_ATTEMPT),
  commit: process.env.GITHUB_SHA,
  tree,
  base: event.pull_request?.base.sha ?? null,
  head: event.pull_request?.head.sha ?? process.env.GITHUB_SHA,
  pr: event.pull_request?.number ?? null,
  scope,
  approved: true,
}, null, 2) + '\n');
