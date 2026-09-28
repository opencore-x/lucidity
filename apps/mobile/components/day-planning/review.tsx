import * as React from 'react';
import { View } from 'react-native';
import type { PlanDraft } from '@/lib/day-plan-draft';
import { draftItemKey } from '@/lib/day-plan-draft';
import { PlanningButton, PlanningCard, PlanningMenu, PlanningText } from './controls';
import { PlanningField, type PlanningFieldHandle } from './field';

export interface PlanningReviewHandle { read: () => PlanDraft }

export function PlanningReview({ draft, locked, onChange, onResolve, onAdd, previousCount, onPrevious, onEditWords, ref }: {
  draft: PlanDraft; locked: boolean; onChange: (draft: PlanDraft) => void;
  onResolve: (words: string) => void; onAdd: () => void; previousCount: number; onPrevious: () => void;
  onEditWords: () => void;
  ref?: React.Ref<PlanningReviewHandle>;
}) {
  const fields = React.useRef(new Map<string, PlanningFieldHandle>());
  const read = React.useCallback(() => ({ ...draft, items: draft.items.map((item) =>
    item.input.kind === 'new' ? { ...item, input: { ...item.input, title: fields.current.get(item.input.taskId)?.read() ?? item.input.title } } : item) }), [draft]);
  React.useImperativeHandle(ref, () => ({ read }), [read]);
  const update = (patch: Partial<PlanDraft>) => onChange({ ...read(), ...patch, pendingSave: null });
  return <View style={{ gap: 20 }}>
    <View style={{ gap: 12 }}>
      <PlanningText size={38} bold>{'Does this\nfeel right?'}</PlanningText>
      <PlanningText muted>{draft.items.length ? 'Keep what fits. Choose one main focus, if you like.' : 'Choose what you want to make room for today.'}</PlanningText>
    </View>
    <View style={{ gap: 10 }}>
      {draft.items.map((item, index) => <PlanningCard key={draftItemKey(item)}>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: -8 }}>
          <View style={{ flex: 1 }}><PlanningText size={11} label muted>{item.input.kind === 'new' ? 'NEW TASK · INBOX'
            : `${item.task?.projectName ?? 'Inbox'}${item.task?.taskNumber ? ` · #${item.task.taskNumber}` : ''}`.toUpperCase()}</PlanningText></View>
          <View style={{ width: 90 }}><PlanningButton label={item.input.focus ? 'Main focus' : 'Set focus'} secondary disabled={locked} onPress={() => update({ items: read().items.map((row, i) =>
            ({ ...row, source: i === index ? 'manual' : row.source, input: { ...row.input, focus: i === index && !item.input.focus } })) })} /></View>
          <PlanningMenu label={`Options for ${item.input.kind === 'new' ? item.input.title : item.task?.title ?? 'unavailable task'}`}
            actions={[{ id: 'remove', title: 'Remove from plan', attributes: { destructive: true, disabled: locked } }]}
            onSelect={() => update({ items: read().items.filter((_, i) => i !== index) })} />
        </View>
        {item.input.kind === 'new'
          ? <PlanningField ref={(handle) => { if (handle) fields.current.set(item.input.taskId, handle); else fields.current.delete(item.input.taskId); }} value={item.input.title} wrap label="Task title" editable={!locked} onChange={(title) => update({ items: draft.items.map((row, i) =>
            i === index && row.input.kind === 'new' ? { ...row, source: 'manual', input: { ...row.input, title } } : row) })} />
          : <PlanningText size={18} bold>{item.task?.title ?? 'Task no longer available'}</PlanningText>}

      </PlanningCard>)}
    </View>
    {draft.unresolved.length > 0 && <View style={{ gap: 12 }}>
      <PlanningText size={18} bold>A few things to clarify</PlanningText>
      <PlanningButton label="Edit my words" secondary align="leading" disabled={locked} onPress={onEditWords} />
      {draft.unresolved.map((words, index) => <PlanningCard key={`${index}:${words}`}>
        <PlanningText>{words}</PlanningText>
        <PlanningButton label="Choose a task for this" secondary align="leading" disabled={locked} onPress={() => onResolve(words)} />
        <PlanningButton label="Leave out" secondary align="leading" disabled={locked} onPress={() => update({ unresolved: draft.unresolved.filter((_, i) => i !== index) })} />
      </PlanningCard>)}
    </View>}
    <View>
      <PlanningButton label="+ Add something else" secondary align="leading" disabled={locked} onPress={onAdd} />
      {previousCount > 0 && <PlanningButton label={`From my last plan (${previousCount})`} secondary align="leading" disabled={locked} onPress={onPrevious} />}
    </View>
    <PlanningText size={12} muted>{'Linked tasks keep their project and deadline.\nThis is your personal plan for today.'}</PlanningText>
  </View>;
}
