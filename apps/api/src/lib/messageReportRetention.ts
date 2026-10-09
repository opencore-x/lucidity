import { messageReports, sql } from '@lucidity/db';
import { db } from './db.js';

export async function purgeExpiredMessageReports() {
  await db.delete(messageReports).where(sql`${messageReports.createdAt} < now() - interval '90 days'`);
}

export function startMessageReportRetention() {
  let running: Promise<void> | undefined;
  const tick = () => {
    if (running) return;
    running = purgeExpiredMessageReports()
      .catch(() => { console.error('[message-reports] Retention failed'); })
      .finally(() => { running = undefined; });
  };
  tick();
  const timer = setInterval(tick, 60 * 60 * 1000);
  timer.unref();
  return async () => { clearInterval(timer); await running; };
}
