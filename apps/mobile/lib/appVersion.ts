/**
 * What Settings says about the running app. The store version and build number belong to the
 * native binary and never change with an over-the-air update, so the update gets its own line:
 * without it, a phone running last night's OTA reads exactly like one that never received it.
 *
 * A dev build's JavaScript comes from whichever Metro it dialled, so there the update line names
 * that Metro, and the commit line comes from Metro too rather than from the last native build.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type Source = { branch: string; commit: string; edited?: boolean };

export type RunningApp = {
  version: string;
  build: string | number | null | undefined;
  updateId?: string | null;
  createdAt?: Date | null;
  isEmbeddedLaunch: boolean;
  /** The branch and commit the running JavaScript was made from, when known. */
  source?: Source | null;
  /** In a dev build, the Metro serving the JavaScript, as `host:port`. */
  metro?: string | null;
};

/** "25 Sep, 11:16" in the phone's own zone. Built by hand: Hermes and Node disagree on Intl output. */
function when(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${date.getDate()} ${MONTHS[date.getMonth()]}, ${hh}:${mm}`;
}

export function describeRunningApp(app: RunningApp): { version: string; update: string; source: string | null } {
  const version = app.build ? `${app.version} (${app.build})` : app.version;
  const source = app.source
    ? [app.source.branch, app.source.commit, app.source.edited ? 'edited' : null].filter(Boolean).join(' · ')
    : null;
  if (app.metro) return { version, update: `Metro ${app.metro}`, source };
  if (app.isEmbeddedLaunch || !app.updateId) return { version, update: 'Built in', source };
  const id = app.updateId.slice(0, 8);
  return { version, update: app.createdAt ? `${when(app.createdAt)} · ${id}` : id, source };
}

/** The stamp from app.config.ts or Metro, or null when it isn't one. */
export function readSource(value: unknown): Source | null {
  if (!value || typeof value !== 'object') return null;
  const { branch, commit, edited } = value as Record<string, unknown>;
  if (typeof branch !== 'string' || typeof commit !== 'string') return null;
  return { branch, commit, edited: edited === true };
}
