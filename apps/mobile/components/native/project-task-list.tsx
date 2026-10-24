import { List, Section, VStack } from '@expo/ui/swift-ui';
import { listRowBackground, listRowInsets, listRowSeparator, listSectionMargins, listStyle, refreshable, scrollDismissesKeyboard } from '@/lib/ui/modifiers';
import { ListBottomInset } from './ListBottomInset';
import { underTitle } from './ListScreen';
import type { ProjectTaskListProps } from './project-task-list.types';

/** Keep native iOS reordering; Android supplies a virtualized scrolling list. */
export function ProjectTaskList({ header, tasks, renderTask, emptyContent, footer, onMove, onRefresh, scrollModifier }: ProjectTaskListProps) {
  return (
    <List modifiers={[...(scrollModifier ? [scrollModifier] : []), listStyle('insetGrouped'), refreshable(onRefresh), scrollDismissesKeyboard('interactively')]}>
      <Section modifiers={[underTitle(), listSectionMargins({ edges: 'bottom', length: 0 })]}>
        <VStack alignment="leading" modifiers={[
          listRowBackground('#00000000'),
          listRowSeparator('hidden'),
          listRowInsets({ top: 8, bottom: 8, leading: 16, trailing: 16 }),
        ]}>{header}</VStack>
      </Section>
      <Section>
        {tasks.length === 0 ? emptyContent : onMove ? (
          <List.ForEach onMove={onMove}>{tasks.map(renderTask)}</List.ForEach>
        ) : tasks.map(renderTask)}
        {footer}
      </Section>
      <ListBottomInset />
    </List>
  );
}
