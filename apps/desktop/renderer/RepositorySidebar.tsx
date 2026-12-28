import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ChevronDown, ChevronRight, FolderOpen, Folders, Inbox, LoaderCircle, LockKeyhole, Megaphone, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Settings2, X } from 'lucide-react';
import type { Workspace } from '../src/protocol';
import { liveTranscriptActivity } from '../src/conversation';
import type { RepositoryPendingCount } from '@lucidity/shared';
import { IconButton, Modal } from './ui';
import { workspaceIsWorking, workspaceNeedsAttention, workspaceReviewReceipt, workspaceStatusLabel } from './workspaceStatus';
import { RepositoryAvatar } from './RepositoryAvatar';
import { useWorkspaceMotion } from './useWorkspaceMotion';
import { WorkspaceLabel } from './WorkspaceLabel';
import { api, errorText } from './api';
import { orderedIds, useSidebarReorder } from './useSidebarReorder';
import { RepositoryFoldersButton } from './RepositoryFoldersButton';
import { CloneRepository } from './CloneRepository';
import { repositoryTint } from './repositoryTint';

export function repositoryId(workspace: Workspace) { return workspace.repoId || workspace.repoPath; }
export function repositoryName(workspace: Workspace) { return repositoryId(workspace).split(/[\\/]/).filter(Boolean).at(-1) || 'Repository'; }
export function worktreeName(workspace: Workspace) {
  if (!workspace.isolated) return 'Main';
  const prefix = `${workspace.repoId} / `;
  return workspace.name.startsWith(prefix) ? workspace.name.slice(prefix.length) : workspace.name;
}

function sidebarStatus(workspace: Workspace) {
  return workspace.providerTurnFailed ? 'Provider error stopped the turn' : workspaceStatusLabel[workspace.status];
}

export type NewRole = 'orchestrator' | 'worker';

/** Memoised: typing in the composer re-renders App, and a long list of worktrees is slow to rebuild. */
export const RepositorySidebar = memo(function RepositorySidebar({ workspaces, restoring, offline, unlisted, localAccessRefused, selected, collapsed, repositoryOrder, worktreeOrder, reviewedWorktreeRuns = {}, onReorder, creatingRepository, creatingWorkerFor, archiving, onToggle, onSelect, onNew, onBrowse, onAnnounce, onRequests, requestCounts, onClose, onArchive, onSettings }: {
  workspaces: Workspace[]; restoring?: boolean; unlisted?: boolean; localAccessRefused?: boolean; selected?: string; collapsed: Record<string, boolean>;
  repositoryOrder: string[]; worktreeOrder: Record<string, string[]>;
  reviewedWorktreeRuns?: Record<string, string>;
  onReorder: (repo: string | undefined, ids: string[]) => void;
  creatingRepository?: string;
  /** The Orchestrator row whose Worker is being created. */
  creatingWorkerFor?: string;
  archiving: ReadonlySet<string>;
  onToggle: (repo: string) => void; onSelect: (workspace: Workspace) => void;
  offline?: boolean;
  onNew: (workspace: Workspace, role: NewRole) => void; onBrowse: () => void; onAnnounce?: () => void;
  onRequests?: (repoId: string) => void;
  requestCounts?: RepositoryPendingCount;
  onClose: (workspace: Workspace) => void; onArchive: (workspace: Workspace) => void;
  onSettings: (workspace: Workspace) => void;
}) {
  const [showRestoring, setShowRestoring] = useState(false);
  useEffect(() => {
    if (!restoring) { setShowRestoring(false); return; }
    const delay = setTimeout(() => setShowRestoring(true), 200);
    return () => clearTimeout(delay);
  }, [restoring]);
  const [renaming, setRenaming] = useState<Workspace>();
  const [menu, setMenu] = useState<{ workspace: Workspace; x: number; y: number; opener: HTMLElement }>();
  const [refreshing, setRefreshing] = useState<ReadonlySet<string>>(new Set());
  const [nameError, setNameError] = useState('');
  const closeMenu = useCallback(() => setMenu(undefined), []);
  const menuWorkspace = menu && workspaces.find(item => item.id === menu.workspace.id);
  const refreshName = async (workspace: Workspace) => {
    if (refreshing.has(workspace.id)) return;
    setRefreshing(previous => new Set(previous).add(workspace.id));
    try { await api.request('refreshWorkspaceName', { workspaceId: workspace.id }); }
    catch (cause) { setNameError(errorText(cause)); }
    finally { setRefreshing(previous => { const next = new Set(previous); next.delete(workspace.id); return next; }); }
  };
  const canAddWorker = (item: Workspace) => item.orchestrationMode === 'orchestrator' && !item.orchestrationPending &&
    !offline && !creatingRepository && !!item.canCreateRoles && !item.preparing && !item.preparationError &&
    !workspaces.some(other => repositoryId(other) === repositoryId(item) && archiving.has(other.id));
  const rows = useWorkspaceMotion(workspaces);
  const motion = new Map(rows.map(row => [row.workspace.id, row.phase]));
  const reorder = useSidebarReorder((scope, ids) => {
    if (scope === undefined) return onReorder(undefined, ids);
    const first = rows.find(({ workspace }) => workspace.id === ids[0]);
    if (!first) return;
    const repo = repositoryId(first.workspace);
    const repoItems = rows.filter(({ workspace }) => repositoryId(workspace) === repo).map(({ workspace }) => workspace);
    const saved = orderedIds(repoItems.sort((a, b) => Number(a.isolated) - Number(b.isolated)).map(item => item.id), worktreeOrder[repo]);
    const changed = new Set(ids);
    const next = ids.values();
    onReorder(repo, saved.map(id => changed.has(id) ? next.next().value! : id));
  });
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
  const savedGroups = useMemo(() => {
    const repos = new Map<string, Workspace[]>();
    for (const { workspace } of rows) {
      const id = repositoryId(workspace);
      repos.set(id, [...(repos.get(id) || []), workspace]);
    }
    return orderedIds([...repos.keys()], repositoryOrder).map(id => [id, repos.get(id)!] as const)
      .filter(([, items]) => items.some(item => item.opened !== false || item.id === selected));
  }, [rows, selected, repositoryOrder]);
  const groupMap = new Map(savedGroups);
  const groupIds = reorder.order(undefined, savedGroups.map(([id]) => id));
  const groups = groupIds.map(id => [id, groupMap.get(id)!] as const);
  const names = groups.map(([, items]) => repositoryName(items[0]));
  return <>
    <div className="repository-heading"><Folders size={16} aria-hidden="true" /><span>Repositories
      <span role="status">{restoring && showRestoring && <>
        <LoaderCircle className="repository-restoring-spinner worktree-spinner" size={13} aria-hidden="true" />
        <span className="sr-only">Restoring repositories and worktrees</span>
      </>}</span>
    </span>
      {onAnnounce && <IconButton label="Announce to agents" disabled={unlisted} onClick={onAnnounce}><Megaphone size={16} /></IconButton>}
      <IconButton label="Open repository" disabled={offline} onClick={onBrowse}><FolderOpen size={16} /></IconButton>
    </div>
    {localAccessRefused && <p className="repository-notice" role="status">This Mac refused offline access. Reconnect to Lucidity to restore it.</p>}
    <nav className="workspace-list" aria-label="Repositories and worktrees">
      {groups.map(([id, items]) => {
        const name = repositoryName(items[0]);
        const duplicate = names.filter(value => value === name).length > 1;
        const main = items.find(item => !item.isolated) || items[0];
        const requestCount = requestCounts?.repositories?.find(row => row.repoId === main.repoId)?.pending ?? 0;
        const hasWorktrees = items.some(item => item.isolated && motion.get(item.id) !== 'exit');
        const pending = creatingRepository === id || items.some(item => archiving.has(item.id));
        const expanded = !collapsed[id];
        const byId = new Map(items.map(item => [item.id, item]));
        const rootIds: string[] = [];
        const children = new Map<string, string[]>();
        for (const itemId of orderedIds([...items].sort((a, b) => Number(a.isolated) - Number(b.isolated)).map(item => item.id), worktreeOrder[id])) {
          const item = byId.get(itemId)!;
          const worker = item.orchestrationMode === 'worker';
          const parentId = worker ? item.orchestratorWorkspaceId : item.assignedByWorkspaceId;
          const parent = parentId && byId.get(parentId);
          if (item.isolated && parent && parent.id !== itemId && motion.get(parent.id) !== 'exit' &&
            parent.orchestrationMode === 'orchestrator' && !parent.orchestrationPending &&
            (worker || item.orchestrationMode === 'direct' && item.hasActiveTurn)) {
            children.set(parent.id, [...(children.get(parent.id) ?? []), itemId]);
          } else rootIds.push(itemId);
        }
        const roots = reorder.order(id, rootIds);
        const displayRows = roots.flatMap(rootId => {
          const scope = JSON.stringify([id, rootId]);
          const workers = reorder.order(scope, children.get(rootId) ?? []);
          return [{ itemId: rootId, scope: id, siblings: roots, parent: undefined },
            ...workers.map(itemId => ({ itemId, scope, siblings: workers, parent: byId.get(rootId) }))];
        });
        const statusSummary = !expanded ? items.filter(item => item.status !== 'idle')
          .map(item => `${worktreeName(item)}: ${sidebarStatus(item)}`).join('; ') : '';
        const lock = main.exclusiveAccountDisplay ?? main.exclusiveAccount;
        const uniform = lock?.id && items.every(item => {
          const route = item.exclusiveAccountDisplay ?? item.exclusiveAccount;
          return route?.id === lock.id && route?.label === lock.label;
        });
        const mixed = !uniform && items.some(item => item.exclusiveAccountDisplay || item.exclusiveAccount?.id ||
          item.exclusiveAccount?.state === 'conflict' || item.exclusiveAccount?.state === 'unverified');
        const restriction = uniform ? `${lock.label} · Codex` : mixed ? 'Account restrictions' : undefined;
        return <section className={`repository-group${restriction ? ' is-exclusive' : ''}`} key={id}
          style={{ '--repository-tint': repositoryTint(id) } as CSSProperties}
          aria-label={restriction && `${name}, ${uniform ? `restricted to ${lock.label} in Codex` : restriction}`} {...reorder.containerProps(undefined, id, groupIds)}>
          <div className={`repository-row ${creatingRepository === id ? 'is-creating' : ''}`} aria-busy={creatingRepository === id}>
            <button className={`repository-toggle ${!expanded && items.some(workspaceNeedsAttention) ? 'has-status' : ''}`}
              {...reorder.props(undefined, id, groupIds, name)}
              title={[id, restriction, statusSummary].filter(Boolean).join('\n')}
              aria-label={statusSummary ? `${name}, ${statusSummary}` : undefined}
              aria-expanded={expanded} onClick={() => onToggle(id)}>
              <span className="repository-label">
                <span className="repository-lead">
                  {expanded ? <ChevronDown size={14} className="repository-chevron" /> : <ChevronRight size={14} className="repository-chevron" />}
                  <RepositoryAvatar repoUrl={main.repoHtmlUrl} />
                </span>
                <span className="repository-name">{name}{duplicate && <small>{id.slice(0, -(name.length + 1))}</small>}</span>
              </span>
              {restriction && <span className="repository-lock" title={restriction} aria-hidden="true">
                <LockKeyhole size={12} /><span>{restriction}</span>
              </span>}
            </button>
            <div className="sidebar-row-actions">
              <IconButton label={`Close ${name}`} title={`Close ${name} in this sidebar. Saved work is kept.`} disabled={pending} onClick={() => onClose(main)}><X size={15} /></IconButton>
              <IconButton label={`New Orchestrator in ${name}`}
                title={main.canCreateRoles ? `New Orchestrator in ${name}` : 'Update Lucidity on your computer to create an Orchestrator here.'}
                disabled={offline || !!creatingRepository || pending || !main.canCreateRoles} onClick={() => onNew(main, 'orchestrator')}>
                {creatingRepository === id && !creatingWorkerFor ? <LoaderCircle size={15} className="worktree-spinner" role="status" aria-label="Creating Orchestrator…" /> : <Plus size={15} />}
              </IconButton>
            </div>
            {main.repoId && onRequests && <button className={`repository-inbox-button${requestCount > 0 ? ' has-pending' : ''}`}
              title={`Requests for ${name}${requestCount > 0 ? ` · ${requestCount} awaiting approval` : ''}`}
              aria-label={`Requests for ${name}${requestCount > 0 ? `, ${requestCount} awaiting approval` : ''}`}
              onClick={() => onRequests(main.repoId!)}><Inbox size={15} />{requestCount > 0 && <span aria-hidden="true">{requestCount > 99 ? '99+' : requestCount}</span>}</button>}
          </div>
          {expanded && <div className="repository-worktrees">
            {displayRows.map(({ itemId, scope, siblings, parent }) => {
              const item = byId.get(itemId)!;
              const receipt = workspaceReviewReceipt(item);
              const readyForReview = !!receipt && receipt !== reviewedWorktreeRuns[item.id] && !archiving.has(item.id);
              const working = workspaceIsWorking(item);
              const activity = working ? liveTranscriptActivity(item.messages)?.message : undefined;
              const jobWait = !activity?.compacting && !activity?.retrying ? activity?.waitingOnJob : undefined;
              const status = readyForReview ? 'Ready to review' : jobWait ?? sidebarStatus(item);
              const orchestrator = item.orchestrationMode === 'orchestrator' && !item.orchestrationPending;
              const role = orchestrator ? 'Orchestrator' : parent ? `Worker for ${worktreeName(parent)}` : '';
              const account = item.exclusiveAccount;
              const display = item.exclusiveAccountDisplay;
              const rowLock = mixed && (display ? (display.id ? `${display.label} · Codex only` : display.label)
                : account?.label ? `${account.label} · Codex only` : account && (
                account.state === 'conflict' ? 'Account conflict' : 'Account verification required'));
              const orderProps = reorder.props(scope, item.id, siblings, worktreeName(item));
              return <div key={item.id} className={`workspace-motion ${motion.get(item.id) ? `workspace-${motion.get(item.id)}` : ''}${parent ? ' workspace-delegated' : ''}`}
                {...reorder.containerProps(scope, item.id, siblings)}
                inert={motion.get(item.id) === 'exit'} aria-hidden={motion.get(item.id) === 'exit' ? true : undefined}>
              <div className={`workspace-row ${item.id === selected ? 'selected' : ''} ${workspaceNeedsAttention(item) ? 'has-status' : ''} ${archiving.has(item.id) ? 'is-archiving' : ''}`} aria-busy={archiving.has(item.id)}
                onContextMenu={event => {
                  event.preventDefault();
                  const opener = event.currentTarget.querySelector<HTMLElement>('.workspace-select')!;
                  const bounds = opener.getBoundingClientRect();
                  setMenu({ workspace: item, x: event.clientX || bounds.left, y: event.clientY || bounds.bottom, opener });
                }}>
                <button className="workspace-select"
                  {...orderProps}
                  title={[item.isolated ? worktreeName(item) : item.branch, role, rowLock, (item.status !== 'idle' || readyForReview) && status].filter(Boolean).join(' · ')}
                  aria-label={`${worktreeName(item)}, ${status}${!item.isolated && item.branch ? `, branch ${item.branch}` : ''}${role ? `, ${role}` : ''}${rowLock ? `, ${rowLock}` : ''}`}
                  aria-current={item.id === selected ? 'page' : undefined}
                  aria-haspopup="menu"
                  onKeyDown={event => {
                    orderProps.onKeyDown(event);
                    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                      event.preventDefault();
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setMenu({ workspace: item, x: bounds.left, y: bounds.bottom, opener: event.currentTarget });
                    }
                  }}
                  onClick={() => onSelect(item)}>
                  <WorkspaceLabel name={worktreeName(item)} isolated={!!item.isolated} branch={item.branch}
                    working={working && !jobWait} failed={item.providerTurnFailed} readyForReview={readyForReview} orchestrator={orchestrator} />
                  {rowLock && <LockKeyhole className="workspace-account-lock" size={12} aria-hidden="true" />}
                </button>
                <div className="sidebar-row-actions">
                  {orchestrator && <IconButton label={`New Worker for ${worktreeName(item)}`}
                    title={item.canCreateRoles ? `New Worker for ${worktreeName(item)}` : 'Update Lucidity on your computer to add a Worker here.'}
                    disabled={!canAddWorker(item)}
                    onClick={() => onNew(item, 'worker')}>
                    {creatingWorkerFor === item.id ? <LoaderCircle size={15} className="worktree-spinner" role="status" aria-label="Creating Worker…" /> : <Plus size={15} />}
                  </IconButton>}
                  <IconButton label={`More actions for ${item.isolated ? worktreeName(item) : `Main in ${name}`}`} title="More actions" popup="menu"
                    onClick={event => {
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setMenu({ workspace: item, x: bounds.left, y: bounds.bottom + 2, opener: event.currentTarget });
                    }}><MoreHorizontal size={15} /></IconButton>
                  {item.isolated
                    ? <IconButton label={`Archive ${worktreeName(item)}`} disabled={!item.canArchive || pending}
                        title={archiving.has(item.id) ? 'Archiving worktree…' : !item.canArchive ? item.composerNotice || 'Connect and use on this device to archive.' : `Archive ${worktreeName(item)}`}
                        onClick={() => onArchive(item)}>
                        {archiving.has(item.id) ? <LoaderCircle size={15} className="worktree-spinner" role="status" aria-label="Archiving worktree…" /> : <Archive size={15} />}
                      </IconButton>
                    : !hasWorktrees && <IconButton label={`Close Main in ${name}`} title="Close Main in this sidebar. Saved work is kept." disabled={pending} onClick={() => onClose(main)}><X size={15} /></IconButton>}
                </div>
              </div></div>;
            })}
          </div>}
        </section>;
      })}
      {!groups.length && !restoring && <div className="sidebar-empty">Open a repository to start, or resume saved work from your paired computer.</div>}
    </nav>
    <span className="sr-only" role="status">{reorder.announcement}</span>
    {menu && menuWorkspace && <WorkspaceContextMenu key={menuWorkspace.id} x={menu.x} y={menu.y} opener={menu.opener} onClose={closeMenu}
      isolated={!!menuWorkspace.isolated} canOpenSettings={!unlisted} onSettings={() => onSettings(menuWorkspace)}
      onNewWorker={menuWorkspace.orchestrationMode === 'orchestrator' && !menuWorkspace.orchestrationPending ? () => onNew(menuWorkspace, 'worker') : undefined}
      canAddWorker={canAddWorker(menuWorkspace)}
      canRename={(menuWorkspace.orchestrationMode !== 'orchestrator' || !!menuWorkspace.orchestrationPending) &&
        !!menuWorkspace.canArchive && creatingRepository !== repositoryId(menuWorkspace) &&
        !workspaces.some(item => repositoryId(item) === repositoryId(menuWorkspace) && archiving.has(item.id))}
      refreshing={refreshing.has(menuWorkspace.id)}
      onRename={() => setRenaming(menuWorkspace)} onRefresh={() => { void refreshName(menuWorkspace); }} />}
    {renaming && <RenameWorktree key={renaming.id} workspace={renaming} onClose={() => setRenaming(undefined)} />}
    {nameError && <Modal title="Couldn’t refresh the name" onClose={() => setNameError('')}><p role="alert">{nameError}</p></Modal>}
  </>;
});

function WorkspaceContextMenu({ x, y, opener, onClose, onSettings, onRename, onRefresh, onNewWorker, canAddWorker, canOpenSettings, isolated, canRename, refreshing }: {
  x: number; y: number; opener: HTMLElement; onClose: () => void; onRename: () => void; onRefresh: () => void;
  /** Present on Orchestrator rows; touch layouts reach New Worker only here. */
  onNewWorker?: () => void; canAddWorker: boolean;
  onSettings: () => void; canOpenSettings: boolean; isolated: boolean; canRename: boolean; refreshing: boolean;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const bounds = menu.current?.getBoundingClientRect();
    if (!bounds) return;
    setPosition({
      left: Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8)),
    });
  }, [x, y]);
  useEffect(() => {
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) onClose(); };
    window.addEventListener('pointerdown', outside);
    window.addEventListener('resize', onClose);
    window.addEventListener('scroll', onClose, true);
    return () => {
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [onClose]);
  const choose = (action: () => void) => { opener.focus(); onClose(); action(); };
  return createPortal(<div ref={menu} className="worktree-context-menu" role="menu" aria-label={isolated ? 'Worktree actions' : 'Main actions'}
    style={position}
    onKeyDown={event => {
      if (['Escape', 'Tab'].includes(event.key)) { event.preventDefault(); opener.focus(); onClose(); }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
        const index = items.indexOf(document.activeElement as HTMLElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
        items[next]?.focus();
      }
    }}>
    {onNewWorker && <button role="menuitem" tabIndex={-1} aria-disabled={!canAddWorker}
      onClick={() => { if (canAddWorker) choose(onNewWorker); }}><Plus size={14} aria-hidden="true" />New Worker</button>}
    {isolated && <><button role="menuitem" tabIndex={-1} aria-disabled={!canRename}
      onClick={() => { if (canRename) choose(onRename); }}><Pencil size={14} />Rename…</button>
    <button role="menuitem" tabIndex={-1} aria-disabled={!canRename || refreshing}
      title="Refresh name from conversation" onClick={() => { if (canRename && !refreshing) choose(onRefresh); }}>
      {refreshing ? <LoaderCircle size={14} className="worktree-spinner" /> : <RefreshCw size={14} />}
      {refreshing ? 'Refreshing name…' : 'Rename automatically'}
    </button></>}
    <button role="menuitem" tabIndex={-1} aria-disabled={!canOpenSettings || undefined} onClick={() => { if (canOpenSettings) choose(onSettings); }}><Settings2 size={14} aria-hidden="true" />Settings</button>
  </div>, document.body);
}

function RenameWorktree({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const [title, setTitle] = useState(worktreeName(workspace));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  return <Modal title="Rename worktree" onClose={onClose} initialFocus={input}>
    <form className="rename-worktree" onSubmit={async event => {
      event.preventDefault(); if (busy || !title.trim()) return;
      setBusy(true); setError('');
      try { await api.request('renameWorkspace', { workspaceId: workspace.id, title: title.trim() }); onClose(); }
      catch (cause) { setError(errorText(cause)); }
      finally { setBusy(false); }
    }}>
      <label>Worktree name<input ref={input} value={title} maxLength={200} disabled={busy}
        onFocus={event => event.currentTarget.select()} onChange={event => setTitle(event.target.value)} /></label>
      {workspace.shortName && <p>{workspace.shortName}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="quiet-button" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-button" disabled={busy || !title.trim()}>{busy ? 'Saving…' : 'Save name'}</button></div>
    </form>
  </Modal>;
}

export function RepositoryPicker({ workspaces, onSelect, onClose, onCloned }: {
  workspaces: Workspace[]; onSelect: (workspace: Workspace) => void; onClose: () => void; onCloned: (workspaceId?: string) => void;
}) {
  const [query, setQuery] = useState('');
  const repos = workspaces.filter(workspace => !workspace.isolated && repositoryId(workspace).toLowerCase().includes(query.toLowerCase()));
  return <Modal title="Open repository" onClose={onClose} className="repository-picker">
    <label className="repository-search"><Search size={17} /><input autoFocus aria-label="Find repository" placeholder="Find a repository…" value={query} onChange={event => setQuery(event.target.value)} /></label>
    <div className="repository-results">
      {repos.map(repo => <button key={repo.id} onClick={() => onSelect(repo)}><RepositoryAvatar repoUrl={repo.repoHtmlUrl} /><span className="repository-name">{repositoryName(repo)}<small>{repositoryId(repo)}</small></span><ChevronRight size={15} /></button>)}
      {!repos.length && <p className="sidebar-empty">{query ? 'No matching repositories on this computer. Clone it below.' : 'No repositories available. Check your paired computer connection.'}</p>}
    </div>
    <CloneRepository onCloned={onCloned} />
    <RepositoryFoldersButton />
  </Modal>;
}
