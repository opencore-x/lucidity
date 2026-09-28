import * as React from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { localPlanDate, type DayPlanItem, type SaveDayPlan } from '@lucidity/shared';
import { dayPlansApi } from '@/api/day-plans';
import { getApiUrl } from '@/api/client';
import { tasksApi } from '@/api/tasks';
import { invalidateTasks } from './taskCache';
import { reconcileSavedTaskReminder } from '@/lib/notifications';

export function usePlanningDay() {
  const read = () => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { date: localPlanDate(new Date(), timeZone), timeZone };
  };
  const [day, setDay] = React.useState(read);
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      setDay((old) => { const next = read(); return next.date === old.date && next.timeZone === old.timeZone ? old : next; });
      clearTimeout(timer);
      const midnight = new Date(); midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(update, Math.max(1000, midnight.getTime() - Date.now()));
    };
    update();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') update(); });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, []);
  return day;
}

export function useDayPlan(date: string) {
  const { userId } = useAuth();
  const queryClient = useQueryClient();
  const key = ['day-plans', getApiUrl(), userId, date];
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => dayPlansApi.get(date, signal),
    enabled: !!userId, staleTime: 30_000, retry: false });
  const save = useMutation({ mutationFn: (input: SaveDayPlan) => dayPlansApi.save(date, input),
    onSuccess: async (plan) => {
      queryClient.setQueryData(key, { plan, previous: query.data?.previous ?? null });
      await invalidateTasks(queryClient);
    } });
  const completion = useMutation({ mutationFn: async (item: DayPlanItem) => {
    if (!item.task?.canComplete) throw new Error('This task can’t be completed here.');
    const state = item.task.completed ? 'pending' : 'completed';
    const task = item.occurrenceId
      ? (await tasksApi.updateOccurrence(item.taskId, item.occurrenceId, { state })).task
      : await tasksApi.complete(item.taskId, state);
    await reconcileSavedTaskReminder(task, false);
  }, onSuccess: async () => {
    await Promise.all([invalidateTasks(queryClient), queryClient.invalidateQueries({ queryKey: ['day-plans'] })]);
  } });
  return { ...query, save, completion, userId };
}
