import * as React from 'react';
import { View } from 'react-native';
import type { DayPlanItem, PlanTask } from '@lucidity/shared';
import type { PlanDraft } from '@/lib/day-plan-draft';
import { draftItemKey } from '@/lib/day-plan-draft';
import { PlanningActions, PlanningButton, PlanningCard, PlanningText } from './controls';
import { PlanningField, type PlanningFieldHandle } from './field';

export interface PlanningReviewHandle { read: () => PlanDraft }

export function PlanningReview({ draft, locked, onChange, onCapture, onResolve, previous, onAdd, ref }: {
  draft: PlanDraft; locked: boolean; onChange: (draft: PlanDraft) => void; onCapture: () => void;
  onResolve: (words: string) => void; previous: DayPlanItem[]; onAdd: (task: PlanTask) => void;
  ref?: React.Ref<PlanningReviewHandle>;
}) {
  const fields = React.useRef(new Map<string, PlanningFieldHandle>());
  React.useImperativeHandle(ref, () => ({ read: () => ({ ...draft, items: draft.items.map((item) =>
    item.input.kind === 'new' ? { ...item, input: { ...item.input, title: fields.current.get(item.input.taskId)?.read() ?? item.input.title } } : item) }) }), [draft]);
  const update = (patch: Partial<PlanDraft>) => onChange({ ...draft, ...patch, pendingSave: null });
  return <View style={{ gap: 22, paddingTop: 16 }}>
    <PlanningText size={36} bold>A little shape for your day.</PlanningText>
    <PlanningText muted>Keep what matters. Choose one main focus, if you like.</PlanningText>
    {draft.items.length === 0 && <PlanningText muted>Your day can be light. Add a task below, or save a clear day.</PlanningText>}
    {draft.items.map((item, index) => <PlanningCard key={draftItemKey(item)}>
      <PlanningText size={12} muted>{item.input.focus ? 'MAIN FOCUS' : item.input.kind === 'new' ? 'NEW · INBOX' : 'EXISTING TASK'}</PlanningText>
      {item.input.kind === 'new'
        ? <PlanningField ref={(handle) => { if (handle) fields.current.set(item.input.taskId, handle); else fields.current.delete(item.input.taskId); }} value={item.input.title} label="Task title" editable={!locked} onChange={(title) => update({ items: draft.items.map((row, i) =>
          i === index && row.input.kind === 'new' ? { ...row, input: { ...row.input, title } } : row) })} />
        : <PlanningText size={21} bold>{item.task?.title ?? 'Task no longer available'}</PlanningText>}
      {!!item.task?.projectName && <PlanningText size={13} muted>{`${item.task.projectName}${item.task.taskNumber ? ` · #${item.task.taskNumber}` : ''}`}</PlanningText>}
      <PlanningActions>
        <PlanningButton label={item.input.focus ? 'Clear focus' : 'Make main focus'} secondary disabled={locked} onPress={() => update({ items: draft.items.map((row, i) =>
          ({ ...row, input: { ...row.input, focus: i === index && !item.input.focus } })) })} />
        <PlanningButton label="Remove" secondary disabled={locked} onPress={() => update({ items: draft.items.filter((_, i) => i !== index) })} />
      </PlanningActions>
    </PlanningCard>)}
    {draft.unresolved.length > 0 && <PlanningText size={20} bold>A few words need your choice</PlanningText>}
    {draft.unresolved.map((words, index) => <PlanningCard key={`${index}:${words}`}>
      <PlanningText>{words}</PlanningText>
      <PlanningText size={13} muted>Choose a task, create one, or leave this out of today’s plan.</PlanningText>
      <PlanningActions>
        <PlanningButton label="Choose task" secondary disabled={locked} onPress={() => onResolve(words)} />
        <PlanningButton label="Leave out" secondary disabled={locked} onPress={() => update({ unresolved: draft.unresolved.filter((_, i) => i !== index) })} />
      </PlanningActions>
    </PlanningCard>)}
    <PlanningButton label="Back to my words" secondary disabled={locked} onPress={onCapture} />
    {previous.length > 0 && <View style={{ gap: 12 }}>
      <PlanningText size={20} bold>From your last plan</PlanningText>
      <PlanningText muted>Bring forward only what still matters today.</PlanningText>
      {previous.map((item) => <PlanningCard key={`${item.taskId}:${item.occurrenceId}`}>
        <PlanningText>{item.task!.title}</PlanningText>
        <PlanningButton label="Add to today" secondary disabled={locked} onPress={() => onAdd(item.task!)} />
      </PlanningCard>)}
    </View>}
  </View>;
}
