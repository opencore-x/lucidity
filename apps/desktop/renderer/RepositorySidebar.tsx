import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, ChevronDown, ChevronRight, FolderOpen, GitBranch, LoaderCircle, Plus, Search, X } from 'lucide-react';
import type { Workspace } from '../src/protocol';
import { IconButton, Modal } from './ui';
import { workspaceNeedsAttention, workspaceStatusLabel } from './workspaceStatus';
import { RepositoryAvatar } from './RepositoryAvatar';
import { useWorkspaceMotion } from './useWorkspaceMotion';

export function repositoryId(workspace: Workspace) { return workspace.repoId || workspace.repoPath; }
export function repositoryName(workspace: Workspace) { return repositoryId(workspace).split(/[\\/]/).filter(Boolean).at(-1) || 'Repository'; }
export function worktreeName(workspace: Workspace) {
  if (!workspace.isolated) return 'Main';
  const prefix = `${workspace.repoId} / `;
  return workspace.name.startsWith(prefix) ? workspace.name.slice(prefix.length) : workspace.name;
}

export function RepositorySidebar({ workspaces, selected, collapsed, creatingRepository, archiving, onToggle, onSelect, onNew, onBrowse, onClose, onArchive }: {
  workspaces: Workspace[]; selected?: string; collapsed: Record<string, boolean>;
  creatingRepository?: string;
  archiving: ReadonlySet<string>;
  onToggle: (repo: string) => void; onSelect: (workspace: Workspace) => void;
  onNew: (workspace: Workspace) => void; onBrowse: () => void;
  onClose: (workspace: Workspace) => void; onArchive: (workspace: Workspace) => void;
}) {
  const rows = useWorkspaceMotion(workspaces);
  const motion = new Map(rows.map(row => [row.workspace.id, row.phase]));
  const known = useRef<Set<string> | null>(workspaces.length ? new Set(workspaces.map(workspace => workspace.id)) : null);
  useEffect(() => {
    if (!known.current) {
      if (workspaces.length) known.current = new Set(workspaces.map(workspace => workspace.id));
      return;
    }
    const previous = known.current;
    const addedRepositories = new Set(workspaces.filter(workspace => workspace.isolated && !previous.has(workspace.id)).map(repositoryId));
    known.current = new Set(workspaces.map(workspace => workspace.id));
    for (const repo of addedRepositories) if (collapsed[repo]) onToggle(repo);
  }, [workspaces, collapsed, onToggle]);
  const groups = useMemo(() => {
    const repos = new Map<string, Workspace[]>();
    for (const { workspace } of rows) {
      const id = repositoryId(workspace);
      repos.set(id, [...(repos.get(id) || []), workspace]);
    }
    return [...repos].filter(([, items]) => items.some(item => item.opened !== false || item.id === selected));
  }, [rows, selected]);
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
        const hasWorktrees = items.some(item => item.isolated && motion.get(item.id) !== 'exit');
        const pending = creatingRepository === id || items.some(item => archiving.has(item.id));
        const expanded = !collapsed[id];
        const statusSummary = !expanded ? items.filter(item => item.status !== 'idle')
          .map(item => `${worktreeName(item)}: ${workspaceStatusLabel[item.status]}`).join('; ') : '';
        return <section className="repository-group" key={id}>
          <div className={`repository-row ${creatingRepository === id ? 'is-creating' : ''}`} aria-busy={creatingRepository === id}>
            <button className={`repository-toggle ${!expanded && items.some(workspaceNeedsAttention) ? 'has-status' : ''}`}
              title={statusSummary ? `${id}\n${statusSummary}` : id}
              aria-label={statusSummary ? `${name}, ${statusSummary}` : undefined}
              aria-expanded={expanded} onClick={() => onToggle(id)}>
              {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <RepositoryAvatar repoUrl={main.repoHtmlUrl} />
              <span className="repository-name">{name}{duplicate && <small>{id.slice(0, -(name.length + 1))}</small>}</span>
            </button>
            <div className="sidebar-row-actions">
              <IconButton label={`Close ${name}`} title={`Close ${name} in this sidebar. Saved work is kept.`} disabled={pending} onClick={() => onClose(main)}><X size={15} /></IconButton>
              <IconButton label={`New worktree in ${name}`} disabled={!!creatingRepository || pending} onClick={() => onNew(main)}>
                {creatingRepository === id ? <LoaderCircle size={15} className="worktree-spinner" role="status" aria-label="Creating worktree…" /> : <Plus size={15} />}
              </IconButton>
            </div>
          </div>
          {expanded && <div className="repository-worktrees">
            {[...items].sort((a, b) => Number(a.isolated) - Number(b.isolated)).map(item =>
              <div key={item.id} className={`workspace-motion ${motion.get(item.id) ? `workspace-${motion.get(item.id)}` : ''}`}
                inert={motion.get(item.id) === 'exit'} aria-hidden={motion.get(item.id) === 'exit' ? true : undefined}>
              <div className={`workspace-row ${item.id === selected ? 'selected' : ''} ${workspaceNeedsAttention(item) ? 'has-status' : ''} ${archiving.has(item.id) ? 'is-archiving' : ''}`} aria-busy={archiving.has(item.id)}>
                <button className="workspace-select"
                  title={`${id} / ${item.shortName ?? worktreeName(item)}${item.shortName && item.shortName !== worktreeName(item) ? `\n${worktreeName(item)}` : ''}\n${item.branch}\n${workspaceStatusLabel[item.status]}`}
                  aria-label={`${worktreeName(item)}, ${workspaceStatusLabel[item.status]}`}
                  aria-current={item.id === selected ? 'page' : undefined}
                  onClick={() => onSelect(item)}>
                  <GitBranch size={14} aria-hidden="true" />
                  <span className={`worktree-title ${item.shortName && item.shortName !== worktreeName(item) ? 'has-short-name' : ''}`}>
                    <span className="worktree-descriptive-name">{worktreeName(item)}</span>
                    {item.shortName && item.shortName !== worktreeName(item) && <span className="worktree-short-name" aria-hidden="true">{item.shortName}</span>}
                  </span>
                </button>
                {(item.isolated || !hasWorktrees) && <div className="sidebar-row-actions">
                  {item.isolated
                    ? <IconButton label={`Archive ${worktreeName(item)}`} disabled={!item.canArchive || pending}
                        title={archiving.has(item.id) ? 'Archiving worktree…' : !item.canArchive ? item.composerNotice || 'Connect and use on this device to archive.' : `Archive ${worktreeName(item)}`}
                        onClick={() => onArchive(item)}>
                        {archiving.has(item.id) ? <LoaderCircle size={15} className="worktree-spinner" role="status" aria-label="Archiving worktree…" /> : <Archive size={15} />}
                      </IconButton>
                    : <IconButton label={`Close Main in ${name}`} title="Close Main in this sidebar. Saved work is kept." disabled={pending} onClick={() => onClose(main)}><X size={15} /></IconButton>}
                </div>}
              </div></div>)}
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
      {repos.map(repo => <button key={repo.id} onClick={() => onSelect(repo)}><RepositoryAvatar repoUrl={repo.repoHtmlUrl} /><span className="repository-name">{repositoryName(repo)}<small>{repositoryId(repo)}</small></span><ChevronRight size={15} /></button>)}
      {!repos.length && <p className="sidebar-empty">{query ? 'No matching repositories.' : 'No repositories available. Check your paired computer connection.'}</p>}
    </div>
  </Modal>;
}
