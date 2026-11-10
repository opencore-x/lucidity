import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FolderOpen, GitBranch, LoaderCircle, Plus, Search } from 'lucide-react';
import type { Workspace } from '../src/protocol';
import { IconButton, Modal } from './ui';
import { workspaceStatusLabel } from './workspaceStatus';

export function repositoryId(workspace: Workspace) { return workspace.repoId || workspace.repoPath; }
export function repositoryName(workspace: Workspace) { return repositoryId(workspace).split(/[\\/]/).filter(Boolean).at(-1) || 'Repository'; }
export function worktreeName(workspace: Workspace) {
  if (!workspace.isolated) return 'Main';
  const prefix = `${workspace.repoId} / `;
  return workspace.name.startsWith(prefix) ? workspace.name.slice(prefix.length) : workspace.name;
}

export function RepositorySidebar({ workspaces, selected, collapsed, creatingRepository, onToggle, onSelect, onNew, onBrowse }: {
  workspaces: Workspace[]; selected?: string; collapsed: Record<string, boolean>;
  creatingRepository?: string;
  onToggle: (repo: string) => void; onSelect: (workspace: Workspace) => void;
  onNew: (workspace: Workspace) => void; onBrowse: () => void;
}) {
  const groups = useMemo(() => {
    const repos = new Map<string, Workspace[]>();
    for (const workspace of workspaces) {
      const id = repositoryId(workspace);
      repos.set(id, [...(repos.get(id) || []), workspace]);
    }
    return [...repos].filter(([, items]) => items.some(item => item.opened !== false || item.id === selected));
  }, [workspaces, selected]);
  const names = groups.map(([, items]) => repositoryName(items[0]));
  return <>
    <div className="repository-heading"><span>Repositories</span><div className="spacer" />
      <IconButton label="Open repository" onClick={onBrowse}><FolderOpen size={16} /></IconButton>
    </div>
    <nav className="workspace-list" aria-label="Repositories and worktrees">
      {groups.map(([id, items]) => {
        const name = repositoryName(items[0]);
        const duplicate = names.filter(value => value === name).length > 1;
        const main = items.find(item => !item.isolated) || items[0];
        const expanded = !collapsed[id];
        const statusSummary = !expanded ? items.filter(item => item.status !== 'idle')
          .map(item => `${worktreeName(item)}: ${workspaceStatusLabel[item.status]}`).join('; ') : '';
        return <section className="repository-group" key={id}>
          <div className={`repository-row ${creatingRepository === id ? 'is-creating' : ''}`} aria-busy={creatingRepository === id}>
            <button className={`repository-toggle ${statusSummary ? 'has-status' : ''}`}
              title={statusSummary ? `${id}\n${statusSummary}` : id}
              aria-label={statusSummary ? `${name}, ${statusSummary}` : undefined}
              aria-expanded={expanded} onClick={() => onToggle(id)}>
              {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span>{name}{duplicate && <small>{id.slice(0, -(name.length + 1))}</small>}</span>
            </button>
            <IconButton label={`New worktree in ${name}`} disabled={!!creatingRepository} onClick={() => onNew(main)}>
              {creatingRepository === id ? <LoaderCircle size={15} className="worktree-spinner" role="status" aria-label="Creating worktree…" /> : <Plus size={15} />}
            </IconButton>
          </div>
          {expanded && <div className="repository-worktrees">
            {[...items].sort((a, b) => Number(a.isolated) - Number(b.isolated)).map(item =>
              <button key={item.id} className={`workspace-row ${item.id === selected ? 'selected' : ''} ${item.status !== 'idle' ? 'has-status' : ''}`}
                title={`${id} / ${worktreeName(item)}\n${item.branch}\n${workspaceStatusLabel[item.status]}`}
                aria-label={`${worktreeName(item)}, ${workspaceStatusLabel[item.status]}`}
                aria-current={item.id === selected ? 'page' : undefined}
                onClick={() => onSelect(item)}>
                <GitBranch size={14} aria-hidden="true" />
                <span className="worktree-title">{worktreeName(item)}</span>
              </button>)}
          </div>}
        </section>;
      })}
      {!groups.length && <div className="sidebar-empty">Open a repository to start, or resume saved work from your paired computer.</div>}
    </nav>
  </>;
}

export function RepositoryPicker({ workspaces, onSelect, onClose }: {
  workspaces: Workspace[]; onSelect: (workspace: Workspace) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const repos = workspaces.filter(workspace => !workspace.isolated && repositoryId(workspace).toLowerCase().includes(query.toLowerCase()));
  return <Modal title="Open repository" onClose={onClose} className="repository-picker">
    <label className="repository-search"><Search size={17} /><input autoFocus aria-label="Find repository" placeholder="Find a repository…" value={query} onChange={event => setQuery(event.target.value)} /></label>
    <div className="repository-results">
      {repos.map(repo => <button key={repo.id} onClick={() => onSelect(repo)}><FolderOpen size={18} /><span>{repositoryName(repo)}<small>{repositoryId(repo)}</small></span><ChevronRight size={15} /></button>)}
      {!repos.length && <p className="sidebar-empty">{query ? 'No matching repositories.' : 'No repositories available. Check your paired computer connection.'}</p>}
    </div>
  </Modal>;
}
