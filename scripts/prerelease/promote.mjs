import { requireFallbackCleanup } from './fallback-cleanup.mjs';
import { api, command, findApproval, repository } from './verify.mjs';

const number = Number(process.argv[2]);
if (!Number.isSafeInteger(number) || number < 1) throw new Error('Usage: node scripts/prerelease/promote.mjs PR_NUMBER');
const pr = api(`pulls/${number}`);
if (pr.state !== 'open' || pr.draft || pr.base.ref !== 'main' || pr.head.repo.full_name !== repository) {
  throw new Error('Promotion requires a ready, open main PR from this repository.');
}
if (pr.base.sha !== api('git/ref/heads/main').object.sha) throw new Error('Main changed. Update the candidate and rerun prerelease.');
command('git', ['fetch', 'origin', `refs/pull/${number}/merge`]);
const tree = command('git', ['rev-parse', 'FETCH_HEAD^{tree}']);
const parents = command('git', ['show', '-s', '--format=%P', 'FETCH_HEAD']).split(' ');
if (parents[0] !== pr.base.sha || parents[1] !== pr.head.sha) throw new Error('GitHub has not refreshed the candidate merge yet. Retry after it does.');
const receipt = findApproval({ tree, pr: number, base: pr.base.sha, head: pr.head.sha });
// Check again immediately before merging. GitHub's head guard also rejects a new dev commit.
const fresh = api(`pulls/${number}`);
requireFallbackCleanup(fresh.body);
if (fresh.base.sha !== pr.base.sha || fresh.head.sha !== pr.head.sha || fresh.draft ||
    api('git/ref/heads/main').object.sha !== pr.base.sha) throw new Error('Candidate changed; rerun prerelease.');
console.log(command('gh', ['pr', 'merge', String(number), '--repo', repository, '--merge', '--match-head-commit', pr.head.sha]));
const merged = api(`pulls/${number}`);
if (!merged.merged || api(`git/commits/${merged.merge_commit_sha}`).tree.sha !== receipt.tree) {
  throw new Error('Promotion did not produce the approved tree. Do not release; inspect the merge and rerun verification.');
}
console.log(`Promoted PR #${number}; prerelease run ${receipt.runId}, tree ${receipt.tree}.`);
