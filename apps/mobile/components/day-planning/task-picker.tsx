import * as React from 'react';
import { View } from 'react-native';
import type { PlanTask } from '@lucidity/shared';
import { PlanningActions, PlanningButton, PlanningCard, PlanningText } from './controls';
import { PlanningField, type PlanningFieldHandle } from './field';

export function PlanningTaskPicker({ query, onQuery, tasks, busy, error, locked, onAdd, onNew, onRetry, field }: {
  query: string; onQuery: (text: string) => void; tasks: PlanTask[]; busy: boolean; error: string | null;
  locked: boolean; onAdd: (task: PlanTask) => void; onNew: (title: string) => void; onRetry: () => void;
  field: React.RefObject<PlanningFieldHandle | null>;
}) {
  return <View style={{ gap: 12 }}>
    <PlanningText size={20} bold>Add to your day</PlanningText>
    <PlanningCard>
      <PlanningField ref={field} value={query} onChange={onQuery} label="Find a task or write a new one" editable={!locked} />
      {!!query.trim() && <PlanningButton label="Create new Inbox task" secondary disabled={locked} onPress={() => onNew(field.current?.read() ?? query)} />}
    </PlanningCard>
    {busy && <PlanningText muted>Finding tasks…</PlanningText>}
    {!!error && <><PlanningText>{error}</PlanningText><PlanningButton label="Try search again" secondary onPress={onRetry} /></>}
    {!busy && !error && tasks.length === 0 && !!query.trim() && <PlanningText muted>No matching tasks. You can create one above.</PlanningText>}
    {tasks.slice(0, 8).map((task) => <PlanningCard key={task.id}>
      <PlanningText bold>{task.title}</PlanningText>
      <PlanningText size={13} muted>{task.projectName ? `${task.projectName}${task.taskNumber ? ` · #${task.taskNumber}` : ''}` : 'Inbox'}</PlanningText>
      <PlanningActions><PlanningButton label="Add existing task" secondary disabled={locked} onPress={() => onAdd(task)} /></PlanningActions>
    </PlanningCard>)}
  </View>;
}
