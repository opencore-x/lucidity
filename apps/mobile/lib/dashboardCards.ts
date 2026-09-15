import type { Task } from '@lucidity/shared';

/** Use the Today screen's date buckets, excluding completed tasks and tomorrow. */
export function todayCardStatement(tasks: readonly Task[], todayEnd: Date): string {
  const todayStart = new Date(todayEnd);
  todayStart.setDate(todayStart.getDate() - 1);
  let due = 0;
  let overdue = 0;
  for (const task of tasks) {
    if (task.status === 'completed' || !task.dueDate) continue;
    const date = new Date(task.dueDate);
    if (Number.isNaN(date.getTime()) || date >= todayEnd) continue;
    if (date < todayStart) overdue += 1;
    else due += 1;
  }
  if (!due && !overdue) return 'Nothing due today. A little breathing room.';
  if (!due)
    return `You have ${overdue} overdue ${overdue === 1 ? 'task' : 'tasks'} to catch up on.`;
  return `You have ${due} ${due === 1 ? 'task' : 'tasks'} due today${overdue ? ` and ${overdue} overdue` : ''}.`;
}
