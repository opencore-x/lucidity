import type { ReactElement, ReactNode } from 'react';
import type { Task } from '@lucidity/shared';
import type { useCollapsingTitle } from '@/lib/collapsingTitle';

export type ProjectTaskListProps = {
  header: ReactNode;
  tasks: Task[];
  renderTask: (task: Task) => ReactElement;
  emptyContent: ReactNode;
  footer?: ReactNode;
  onMove?: (from: number[], to: number) => void;
  onRefresh: () => Promise<void>;
  scrollModifier?: ReturnType<typeof useCollapsingTitle>['scrollModifier'];
};
