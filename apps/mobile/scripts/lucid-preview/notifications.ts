export * from '../android-task-preview/notifications';
export async function ensureReminderDelivery() {
  return 'server' as const;
}
let account: string | null = null;
export function setReminderAccount(value: string | null) {
  account = value;
}
export function reminderAccountIs(value: string) {
  return account === value;
}
export async function reconcileDeviceReminders() {}
