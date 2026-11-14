import { ArrowDown, ArrowUp, GitBranch } from 'lucide-react';
import type { Changes } from '../src/protocol';

export function GitStatusFooter({ changes, branch, error }: {
  changes?: Changes; branch: string; error?: string;
}) {
  const name = changes?.branch || branch;
  const counts = !error && changes?.upstream && changes.ahead !== undefined && changes.behind !== undefined;
  const detail = error ? `Git status unavailable: ${error}` : !changes ? 'Checking Git status…'
    : changes.branch === 'detached' ? 'Detached HEAD — no branch is checked out.'
    : changes.upstream === null ? 'No upstream branch is configured.'
    : changes.upstream === undefined ? 'Update or restart the Lucidity service to see upstream status.'
    : counts ? `${changes.upstream}: ${changes.ahead} outgoing, ${changes.behind} incoming commits. Based on the last fetch.`
    : `${changes.upstream}: counts unavailable. Fetch the upstream branch to update its remote state.`;
  return <footer className="git-status-footer" aria-label="Repository status">
    <span className="git-status-branch" title={`${name}\n${detail}`}><GitBranch size={13} /><span>{name}</span></span>
    {counts ? <span className="git-status-counts">
      <span aria-label={`${changes.ahead} unpushed commits`} title={`${changes.ahead} unpushed commits · Outgoing to ${changes.upstream}`}><ArrowUp size={12} />{changes.ahead}</span>
      <span aria-label={`${changes.behind} incoming commits`} title={`${changes.behind} incoming commits · From ${changes.upstream}, based on the last fetch`}><ArrowDown size={12} />{changes.behind}</span>
    </span> : <span className="git-status-detail" title={detail}>{error ? 'Unavailable' : !changes ? 'Checking…'
      : changes.branch === 'detached' ? 'Detached' : changes.upstream === null ? 'No upstream' : 'Unknown'}</span>}
  </footer>;
}
