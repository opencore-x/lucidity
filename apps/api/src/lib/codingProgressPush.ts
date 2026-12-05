import { reminderDevices, eq, and } from '@lucidity/db';
import { db } from './db.js';
import type { CodingAlert } from '../room/codingProgressAlerts.js';
import type { ComputerWarning } from '../room/computerAlerts.js';

/** Reuses notification permission and token registration. No source text goes to the lock screen. */
export function sendCodingProgressPush(alert: CodingAlert): Promise<void> {
  return pushToAccount(alert.accountId, { title: 'Coding session needs attention',
    body: 'Open Lucidity to review its progress. The session has not been stopped.',
    ttl: 300, data: { kind: 'coding-progress', ...alert } });
}

export function sendComputerWarningPush(warning: ComputerWarning): Promise<void> {
  const megabytes = warning.freeBytes / 1024 ** 2;
  const free = megabytes < 1024 ? `${Math.round(megabytes)} MB` : `${(megabytes / 1024).toFixed(1)} GB`;
  const full = warning.alert === 'disk_full';
  return pushToAccount(warning.accountId, {
    title: `${warning.computerName} ${full ? 'ran out of disk space' : 'is low on disk space'}`,
    body: full ? `Something just failed for lack of space. ${free} free now.`
      : `${free} free. Photos, replies and automations can fail until you free some.`,
    ttl: 3600, data: { kind: 'computer-alert', accountId: warning.accountId, computerId: warning.computerId } });
}

async function pushToAccount(accountId: string, message: { title: string; body: string; ttl: number; data: Record<string, unknown> }): Promise<void> {
  const devices = await db.select().from(reminderDevices)
    .where(and(eq(reminderDevices.userId, accountId), eq(reminderDevices.disabled, false)));
  await Promise.allSettled(devices.map(async device => {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json',
        ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ to: device.pushToken, sound: 'default', channelId: 'coding-progress', ...message }),
    });
    if (!response.ok) throw new Error('The notification was not accepted.');
    const result = await response.json() as { data?: { status?: string; details?: { error?: string } } };
    if (result.data?.details?.error === 'DeviceNotRegistered')
      await db.update(reminderDevices).set({ disabled: true }).where(and(eq(reminderDevices.id, device.id), eq(reminderDevices.pushToken, device.pushToken)));
  }));
}
