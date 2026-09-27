import { View } from 'react-native';
import type { DayPlan, DayPlanItem } from '@lucidity/shared';
import { PlanningActions, PlanningButton, PlanningCard, PlanningText } from './controls';

export function PlanningSaved({ plan, busy, onToggle, onOpen, onEdit, historical = false }: {
  plan: DayPlan; busy: boolean; onToggle: (item: DayPlanItem) => void;
  onOpen: (item: DayPlanItem) => void; onEdit: () => void; historical?: boolean;
}) {
  const completed = plan.items.filter((item) => item.task?.completed).length;
  const items = [...plan.items].sort((a, b) => Number(b.focus) - Number(a.focus));
  return <View style={{ gap: 22, paddingTop: 20 }}>
    <PlanningText size={40} bold>{historical ? 'A day you planned.' : 'Your day,\nwith intention.'}</PlanningText>
    <PlanningText muted>{plan.items.length ? `${completed} of ${plan.items.length} done. ${historical ? 'Your original choices are kept here.' : 'One thing at a time.'}` : 'A clear day. Leave room for whatever comes.'}</PlanningText>
    {items.map((item) => <PlanningCard key={`${item.taskId}:${item.occurrenceId}`}>
      {item.focus && <PlanningText size={12} muted>MAIN FOCUS</PlanningText>}
      <PlanningText size={item.focus ? 30 : 21} bold>{item.task?.title ?? 'Task no longer available'}</PlanningText>
      {item.task && <>
        <PlanningText size={13} muted>{`${item.task.completed ? 'Done · ' : ''}${item.task.projectName ?? 'Inbox'}${item.task.taskNumber ? ` · #${item.task.taskNumber}` : ''}`}</PlanningText>
        <PlanningActions>
          {item.task.canComplete && !historical && <PlanningButton label={item.task.completed ? 'Undo completion' : 'Mark complete'} secondary disabled={busy} onPress={() => onToggle(item)} />}
          <PlanningButton label="Open task" secondary disabled={busy} onPress={() => onOpen(item)} />
        </PlanningActions>
      </>}
    </PlanningCard>)}
    {!historical && <PlanningButton label="Adjust my plan" secondary disabled={busy} onPress={onEdit} />}
  </View>;
}
