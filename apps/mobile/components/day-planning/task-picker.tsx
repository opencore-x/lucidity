import * as React from 'react';
import { ActivityIndicator, View } from 'react-native';
import type { PlanTask } from '@lucidity/shared';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { PlanningButton, PlanningCard, PlanningIconButton, PlanningText } from './controls';
import { PlanningField, type PlanningFieldHandle } from './field';

export function PlanningTaskPicker({ query, onQuery, tasks, busy, error, locked, onAdd, onNew, onRetry, field, chosen }: {
  query: string; onQuery: (text: string) => void; tasks: PlanTask[]; busy: boolean; error: string | null;
  locked: boolean; onAdd: (task: PlanTask) => void; onNew: (title: string) => void; onRetry: () => void;
  field: React.RefObject<PlanningFieldHandle | null>; chosen: string[];
}) {
  const { colorScheme } = useColorScheme();
  return <View style={{ gap: 20 }}>
    <PlanningText size={32} bold>Make room for…</PlanningText>
    <PlanningCard><PlanningField ref={field} value={query} onChange={onQuery} label="Find a task or write a new one" editable={!locked} /></PlanningCard>
    {!!query.trim() && <PlanningButton label="+ Create a new Inbox task" secondary align="leading" disabled={locked} onPress={() => onNew(field.current?.read() ?? query)} />}
    {busy && <ActivityIndicator accessibilityLabel="Finding tasks" />}
    {!!error && <><PlanningText muted>Couldn’t search your tasks. Try again, or create a new task above.</PlanningText><PlanningButton label="Try search again" secondary onPress={onRetry} /></>}
    {!busy && !error && tasks.length === 0 && <PlanningText muted>{query.trim() ? 'No matching tasks. You can create one above.' : 'Search by title, project or task number.'}</PlanningText>}
    {tasks.slice(0, 8).map((task) => {
      const selected = chosen.includes(`${task.id}:${task.occurrenceId ?? ''}`);
      return <View key={`${task.id}:${task.occurrenceId}`} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingBottom: 16, borderBottomWidth: 0.5, borderColor: COLORS[colorScheme].border }}>
        <View style={{ flex: 1, gap: 5 }}>
          <PlanningText size={17}>{task.title}</PlanningText>
          <PlanningText size={12} muted>{task.projectName ? `${task.projectName}${task.taskNumber ? ` · #${task.taskNumber}` : ''}` : 'Inbox'}</PlanningText>
        </View>
        <PlanningIconButton icon={selected ? 'checked' : 'plus'} label={selected ? `${task.title} is in your plan` : `Add ${task.title}`} disabled={locked || selected} selected={selected} onPress={() => onAdd(task)} />
      </View>;
    })}
  </View>;
}
