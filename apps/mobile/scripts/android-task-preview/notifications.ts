export async function scheduleTaskReminder(id: string, title: string, date: Date) {
  console.log('TASK_PREVIEW_REMINDER', JSON.stringify({ id, title, date }));
}
export async function cancelTaskReminder(id: string) {
  console.log('TASK_PREVIEW_CANCEL_REMINDER', id);
}
