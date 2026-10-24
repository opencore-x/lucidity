import type { ReactElement, ReactNode } from 'react';
import type { Task } from '@lucidity/shared';

export type ProjectTaskListProps = {
  header: ReactNode;
  tasks: Task[];
  renderTask: (task: Task) => ReactElement;
  emptyContent: ReactNode;
  footer?: ReactNode;
  onMove?: (from: number[], to: number) => void;
  onRefresh: () => Promise<void>;
};
