/**
 * What Settings says about the running app. The store version and build number belong to the
 * native binary and never change with an over-the-air update, so the update gets its own line:
 * without it, a phone running last night's OTA reads exactly like one that never received it.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type RunningApp = {
  version: string;
  build: string | number | null | undefined;
  updateId?: string | null;
  createdAt?: Date | null;
  isEmbeddedLaunch: boolean;
};

/** "25 Sep, 11:16" in the phone's own zone. Built by hand: Hermes and Node disagree on Intl output. */
function when(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${date.getDate()} ${MONTHS[date.getMonth()]}, ${hh}:${mm}`;
}

export function describeRunningApp(app: RunningApp): { version: string; update: string } {
  const version = app.build ? `${app.version} (${app.build})` : app.version;
  if (app.isEmbeddedLaunch || !app.updateId) return { version, update: 'Built in' };
  const id = app.updateId.slice(0, 8);
  return { version, update: app.createdAt ? `${when(app.createdAt)} · ${id}` : id };
}
