import type { Task, TaskOccurrence } from '@lucidity/shared';

export const REMINDER_DAYS = [
  { value: 0, label: 'Same day' }, { value: 1, label: 'Day before' },
  { value: 2, label: 'Two days before' }, { value: 7, label: 'Week before' },
];
export const localCalendarDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const localClockTime = (date: Date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
export const dateLabel = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString([], { dateStyle: 'medium' });
export const reminderClock = (time: string) => new Date(`2000-01-01T${time}:00`);
export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function visibleOccurrences(task: Task, rows: TaskOccurrence[], history: boolean, focusedId?: string) {
  const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
  return unique.filter((row) => row.id === focusedId || row.state !== 'cancelled' && (history || row.id === task.currentOccurrenceId))
    .sort((a, b) => {
      if (a.id === focusedId) return -1;
      if (b.id === focusedId) return 1;
      if (a.id === task.currentOccurrenceId) return -1;
      if (b.id === task.currentOccurrenceId) return 1;
      if (a.state === 'pending' && b.state !== 'pending') return -1;
      if (b.state === 'pending' && a.state !== 'pending') return 1;
      return a.state === 'pending'
        ? a.dueDate.localeCompare(b.dueDate)
        : b.dueDate.localeCompare(a.dueDate);
    });
}
