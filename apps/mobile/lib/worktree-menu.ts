import type { WorkerLane } from '../hooks/useWorktrees';
import { workerNeedsAttention } from './workerAttention';

export interface WorkspaceMenuProps {
  restoring?: boolean;
  repoId?: string;
  repoLabel?: string;
  selectedWorker?: string | null;
  workers: WorkerLane[];
  repos: { id: string; label: string; desktopWorktrees?: WorkerLane[] }[];
  attention: string[];
  onMain: () => void;
  onWorker: (id: string) => void;
  onNewWorker: () => void;
  onRepo: (id: string) => void;
  onRepoWorkspace?: (repoId: string, workerId: string | null) => void;
  onChooseRepo: () => void;
}
export interface WorkspaceMenuItem {
  id: string;
  title: string;
  selected?: boolean;
  attention?: boolean;
  action: () => void;
  children?: WorkspaceMenuItem[];
}

export function worktreeDisplayName(lane?: Pick<WorkerLane, 'title' | 'shortName'>): string {
  return lane?.title.trim() || lane?.shortName || 'Worktree';
}

export function desktopWorkspaceRepos(
  navigation: { computerId: string; openRepos: string[] } | undefined,
  computerId: string | undefined,
  closedOnMobile: string[] = [],
): string[] {
  if (!navigation || navigation.computerId !== computerId) return [];
  const closed = new Set(closedOnMobile);
  return navigation.openRepos.filter(id => !closed.has(id));
}

export function workspaceMenuGroups(
  props: WorkspaceMenuProps,
  { nestCurrentRepo = false }: { nestCurrentRepo?: boolean } = {},
): { title: string; items: WorkspaceMenuItem[] }[] {
  const currentWorkspaces = props.repoId ? [
    { id: 'main', title: 'Main', selected: !props.selectedWorker,
      attention: props.attention.includes(props.repoId), action: props.onMain },
    ...props.workers.filter(lane => lane.repoId === props.repoId && !lane.archived).map(lane => ({
      id: lane.workerId,
      title: worktreeDisplayName(lane),
      selected: lane.workerId === props.selectedWorker,
      attention: workerNeedsAttention(lane, props.selectedWorker),
      action: () => props.onWorker(lane.workerId),
    })),
  ] : [];
  const groups: { title: string; items: WorkspaceMenuItem[] }[] = [];
  if (props.repoId) {
    groups.push({ title: 'New', items: [
      { id: 'new-worktree', title: 'New worktree', action: props.onNewWorker },
      { id: 'choose-repo', title: 'Choose repo', action: props.onChooseRepo },
    ] });
    if (!nestCurrentRepo) groups.push({ title: `Worktrees - ${props.repoLabel}`, items: currentWorkspaces });
  }
  const repos: WorkspaceMenuProps['repos'] = nestCurrentRepo && props.repoId && !props.repos.some(repo => repo.id === props.repoId)
    ? [{ id: props.repoId, label: props.repoLabel || props.repoId }, ...props.repos]
    : props.repos;
  groups.push({
    title: 'Repositories',
    items: repos.map(repo => {
      const selected = repo.id === props.repoId;
      if (selected && nestCurrentRepo) return {
        id: `repo:${repo.id}`,
        title: repo.label,
        selected,
        attention: currentWorkspaces.some(item => item.attention && !item.selected),
        action: () => props.onRepo(repo.id),
        children: currentWorkspaces,
      };
      const open = props.onRepoWorkspace;
      const workers = repo.desktopWorktrees?.filter(lane => !lane.archived && lane.repoId === repo.id) ?? [];
      const children: WorkspaceMenuItem[] | undefined = !selected && open && workers.length ? [
        { id: `repo-main:${repo.id}`, title: 'Main', action: () => open(repo.id, null) },
        ...workers.map(lane => ({ id: lane.workerId, title: worktreeDisplayName(lane),
          attention: workerNeedsAttention(lane), action: () => open(repo.id, lane.workerId) })),
      ] : undefined;
      return {
        id: `repo:${repo.id}`,
        title: repo.label,
        selected,
        attention: props.attention.includes(repo.id) || children?.some(item => item.attention),
        action: () => props.onRepo(repo.id),
        children,
      };
    }),
  });
  return groups;
}
