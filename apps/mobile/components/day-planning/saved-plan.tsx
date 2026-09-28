import { Pressable, View } from 'react-native';
import type { DayPlan, DayPlanItem } from '@lucidity/shared';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { PlanningCard, PlanningIconButton, PlanningText } from './controls';

export function PlanningSaved({ plan, busy, onToggle, onOpen, historical = false }: {
  plan: DayPlan; busy: boolean; onToggle: (item: DayPlanItem) => void;
  onOpen: (item: DayPlanItem) => void; historical?: boolean;
}) {
  const { colorScheme } = useColorScheme();
  const completed = plan.items.filter((item) => item.task?.completed).length;
  const items = [...plan.items].sort((a, b) => Number(b.focus) - Number(a.focus));
  const row = (item: DayPlanItem) => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <PlanningIconButton icon={item.task?.completed ? 'checked' : 'circle'} selected={!!item.task?.completed}
      label={`${item.task?.completed ? 'Undo completion of' : 'Complete'} ${item.task?.title ?? 'unavailable task'}`}
      disabled={busy || historical || !item.task?.canComplete} onPress={() => onToggle(item)} />
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${item.task?.title ?? 'unavailable task'}`}
      disabled={busy || !item.task} onPress={() => onOpen(item)} style={{ flex: 1, gap: 4, minHeight: 48, justifyContent: 'center', paddingVertical: 8 }}>
      <PlanningText size={item.focus ? 23 : 17} bold={item.focus} muted={!!item.task?.completed}
        style={item.task?.completed ? { textDecorationLine: 'line-through' } : undefined}>{item.task?.title ?? 'Task no longer available'}</PlanningText>
      {item.task && <PlanningText size={12} muted>{`${item.task.projectName ?? 'Inbox'}${item.task.taskNumber ? ` · #${item.task.taskNumber}` : ''}`}</PlanningText>}
    </Pressable>
  </View>;
  return <View style={{ gap: 26, paddingTop: 22 }}>
    <View style={{ gap: 12 }}>
      <PlanningText size={38} bold>{historical ? 'A day you planned.' : 'Your day,\na little clearer.'}</PlanningText>
      <PlanningText muted>{plan.items.length ? `${completed} of ${plan.items.length} done. ${historical ? 'Your choices are kept here.' : 'One thing at a time.'}` : 'A clear day. Leave room for whatever comes.'}</PlanningText>
    </View>
    <View style={{ gap: 12 }}>
      {items.map((item) => item.focus
        ? <PlanningCard key={`${item.taskId}:${item.occurrenceId}`}><PlanningText size={11} label muted>YOUR MAIN FOCUS</PlanningText>{row(item)}</PlanningCard>
        : <View key={`${item.taskId}:${item.occurrenceId}`} style={{ borderBottomWidth: 0.5, borderColor: COLORS[colorScheme].border, paddingVertical: 8 }}>{row(item)}</View>)}
    </View>
  </View>;
}
