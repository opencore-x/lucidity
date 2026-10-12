import type { UnmergedWork } from '@lucidity/shared';
import type { WorkerLane } from '../hooks/useWorktrees';
import { workerNeedsAttention } from './workerAttention';

export interface WorkspaceMenuProps {
  repoId: string;
  repoLabel: string;
  selectedWorker: string | null;
  workers: WorkerLane[];
  repos: { id: string; label: string }[];
  attention: string[];
  scrim: string;
  onMain: () => void;
  onWorker: (id: string) => void;
  onNewWorker: () => void;
  onRestore: (id: string) => void;
  /** Absent when the paired computer cannot delete worktrees, so no Delete rows are offered. */
  onDelete?: (id: string) => void;
  onRepo: (id: string) => void;
  onChooseRepo: () => void;
}
export interface WorkspaceMenuItem {
  id: string;
  title: string;
  selected?: boolean;
  attention?: boolean;
  destructive?: boolean;
  action: () => void;
}
/** The question asked before an archived worktree that still holds work is deleted. */
export function deleteWorktreePrompt(unmerged: UnmergedWork): string {
  if (!unmerged.commits)
    return 'This worktree has uncommitted files that were never saved to a branch. Delete anyway?';
  const commits =
    unmerged.commits === 1
      ? "1 commit that isn't in main"
      : `${unmerged.commits} commits that aren't in main`;
  return unmerged.uncommitted
    ? `This worktree has ${commits}, and uncommitted files. Delete anyway?`
    : `This worktree has ${commits}. Delete anyway?`;
}
export function workspaceMenuGroups(
  props: WorkspaceMenuProps,
): { title: string; items: WorkspaceMenuItem[] }[] {
  const workers = props.workers.filter((lane) => lane.repoId === props.repoId);
  return [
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
            title: lane.title,
            selected: lane.workerId === props.selectedWorker,
            attention: workerNeedsAttention(lane, props.selectedWorker),
            action: () => props.onWorker(lane.workerId),
          })),
      ],
    },
    {
      title: 'Repositories',
      items: props.repos.map((repo) => ({
        id: `repo:${repo.id}`,
        title: repo.label,
        selected: repo.id === props.repoId,
        attention: props.attention.includes(repo.id),
        action: () => props.onRepo(repo.id),
      })),
    },
    ...(workers.some((lane) => lane.archived)
      ? [
          {
            title: 'Archived',
            items: workers
              .filter((lane) => lane.archived)
              .flatMap((lane): WorkspaceMenuItem[] => [
                {
                  id: `restore:${lane.workerId}`,
                  title: `Restore ${lane.title}`,
                  action: () => props.onRestore(lane.workerId),
                },
                ...(props.onDelete
                  ? [
                      {
                        id: `delete:${lane.workerId}`,
                        title: `Delete ${lane.title}`,
                        destructive: true,
                        action: () => props.onDelete?.(lane.workerId),
                      },
                    ]
                  : []),
              ]),
          },
        ]
      : []),
  ];
}
