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
): { title: string; items: WorkspaceMenuItem[] }[] {
  const workers = props.workers.filter((lane) => lane.repoId === props.repoId);
  const current = props.repoId ? [
    {
      title: 'New',
      items: [
        {
          id: 'new-worktree',
          title: 'New worktree',
          action: props.onNewWorker,
        },
        { id: 'choose-repo', title: 'Choose repo', action: props.onChooseRepo },
      ],
    },
    {
      title: `Worktrees - ${props.repoLabel}`,
      items: [
        {
          id: 'main',
          title: 'Main',
          selected: !props.selectedWorker,
          attention: props.attention.includes(props.repoId),
          action: props.onMain,
        },
        ...workers
          .filter((lane) => !lane.archived)
          .map((lane) => ({
            id: lane.workerId,
            title: worktreeDisplayName(lane),
            selected: lane.workerId === props.selectedWorker,
            attention: workerNeedsAttention(lane, props.selectedWorker),
            action: () => props.onWorker(lane.workerId),
          })),
      ],
    },
    ] : [];
  return [...current, {
    title: 'Repositories',
    items: props.repos.map(repo => {
      const open = props.onRepoWorkspace;
      const workers = repo.desktopWorktrees?.filter(lane => !lane.archived && lane.repoId === repo.id) ?? [];
      const children: WorkspaceMenuItem[] | undefined = repo.id !== props.repoId && open && workers.length ? [
        { id: `repo-main:${repo.id}`, title: 'Main', action: () => open(repo.id, null) },
        ...workers.map(lane => ({ id: lane.workerId, title: worktreeDisplayName(lane),
          attention: workerNeedsAttention(lane), action: () => open(repo.id, lane.workerId) })),
      ] : undefined;
      return {
        id: `repo:${repo.id}`,
        title: repo.label,
        selected: repo.id === props.repoId,
        attention: props.attention.includes(repo.id) || children?.some(item => item.attention),
        action: () => props.onRepo(repo.id),
        children,
      };
    }),
  }];
}
