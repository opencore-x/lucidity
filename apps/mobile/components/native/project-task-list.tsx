import { List, Section } from '@expo/ui/swift-ui';
import { listStyle, refreshable, scrollDismissesKeyboard } from '@/lib/ui/modifiers';
import type { ProjectTaskListProps } from './project-task-list.types';

/** Keep native iOS reordering; Android supplies a virtualized scrolling list. */
export function ProjectTaskList({ header, tasks, renderTask, emptyContent, footer, onMove, onRefresh }: ProjectTaskListProps) {
  return (
    <List modifiers={[listStyle('insetGrouped'), refreshable(onRefresh), scrollDismissesKeyboard('interactively')]}>
      <Section>
        {header}
        {tasks.length === 0 ? emptyContent : onMove ? (
          <List.ForEach onMove={onMove}>{tasks.map(renderTask)}</List.ForEach>
        ) : tasks.map(renderTask)}
        {footer}
      </Section>
    </List>
  );
}
