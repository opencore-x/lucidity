import { ArrowDown, ArrowUp, GitBranch, RefreshCw } from 'lucide-react';
import type { Changes } from '../src/protocol';
import { IconButton } from './ui';

export function GitStatusFooter({ changes, branch, error, refreshing, onRefresh }: {
  changes?: Changes; branch: string; error?: string; refreshing: boolean; onRefresh: () => void;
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
    {counts ? <span className="git-status-counts" title={detail}>
      <span aria-label={`${changes.ahead} unpushed commits`}><ArrowUp size={12} />{changes.ahead}</span>
      <span aria-label={`${changes.behind} incoming commits`}><ArrowDown size={12} />{changes.behind}</span>
    </span> : <span className="git-status-detail" title={detail}>{error ? 'Unavailable' : !changes ? 'Checking…'
      : changes.branch === 'detached' ? 'Detached' : changes.upstream === null ? 'No upstream' : 'Unknown'}</span>}
    <IconButton label="Refresh Git status" title="Refresh local Git status · remote counts reflect the last fetch" disabled={refreshing}
      onClick={onRefresh}><RefreshCw size={13} /></IconButton>
  </footer>;
}
