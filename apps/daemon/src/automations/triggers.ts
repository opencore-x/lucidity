/**
 * Decides whether something happened that an approved automation is waiting for. What has been
 * handled is saved with the run it starts, so one event starts one run, restarts included.
 */
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import type { AutomationRunEvent, AutomationTrigger } from '@lucidity/shared';
import { GH_PATH } from '../coding/listPrs.js';
import { connectionOutages, type ConnectionEvent } from '../connectionHistory.js';
import { formatSpace, freeDiskBytes } from '../diskSpace.js';
import { duration } from './measure.js';

export interface Release {
  id: string;
  name: string;
  url: string;
  publishedAt: string;
}
export interface OverdueTask {
  id: string;
  title: string;
  due: string;
}
export interface TriggerSignals {
  freeBytes(): Promise<number>;
  connectionEvents(): ConnectionEvent[];
  releases(repository: string): Promise<Release[]>;
  overdueTasks(projectId?: string): Promise<OverdueTask[]>;
}

export interface TriggerState {
  seen: string[];
  armed?: boolean;
  firedAt?: number;
  checkedAt?: number;
  baselined?: boolean;
  problem?: string;
}
export interface TriggerCheck {
  /** Saved when nothing starts. */
  idle: TriggerState[];
  /** Saved together with the run, when one starts. */
  fired: TriggerState[];
  event?: AutomationRunEvent;
}

const GB = 1024 ** 3;
const SEEN_LIMIT = 500;
/** How often the slower signals are asked for. The rest are read on every tick. */
const POLL_MS: Partial<Record<AutomationTrigger['kind'], number>> = {
  release: 5 * 60_000,
  'task-overdue': 10 * 60_000,
};

type Found = { key: string; summary: string };

export async function checkTriggers(
  triggers: AutomationTrigger[],
  saved: TriggerState[],
  signals: TriggerSignals,
  context: { approvedAt: number; now: number; timezone: string },
): Promise<TriggerCheck> {
  const { approvedAt, now, timezone } = context;
  const idle: TriggerState[] = [];
  const fired: TriggerState[] = [];
  const found: Found[] = [];
  const kinds = new Set<string>();
  const time = (at: number) =>
    new Date(at).toLocaleString('en-GB', { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' });
  for (const [index, trigger] of triggers.entries()) {
    const state: TriggerState = { ...(saved[index] ?? { seen: [] }) };
    const poll = POLL_MS[trigger.kind];
    if (poll && state.checkedAt && now - state.checkedAt < poll) {
      idle.push(state);
      fired.push(state);
      continue;
    }
    if (poll) state.checkedAt = now;
    let events: Found[] = [];
    try {
      if (trigger.kind === 'disk-below') {
        const free = await signals.freeBytes();
        // A little above the limit again before it counts as a new event.
        if (free > trigger.gigabytes * GB * 1.05) state.armed = true;
        if (free < trigger.gigabytes * GB && state.armed !== false)
          events = [{ key: `disk:${now}`, summary: `Free disk is ${formatSpace(free)}, below the ${trigger.gigabytes} GB limit.` }];
      } else if (trigger.kind === 'connection-down') {
        events = connectionOutages(signals.connectionEvents(), now)
          // An outage that has not ended is left for the check after the computer is back online.
          .filter((outage) => outage.cause === 'drop' && outage.start >= approvedAt && outage.end < now &&
            outage.end - outage.start >= trigger.minutes * 60_000)
          .map((outage) => ({
            key: `connection:${outage.start}`,
            summary: `The connection was down for ${duration(Math.round((outage.end - outage.start) / 1000))}, from ${time(outage.start)} to ${time(outage.end)}. This ran once it was back online.`,
          }));
      } else if (trigger.kind === 'release') {
        events = (await signals.releases(trigger.repository))
          .filter((release) => Date.parse(release.publishedAt) >= approvedAt)
          .map((release) => ({
            key: `release:${trigger.repository}:${release.id}`,
            summary: `${trigger.repository} published ${release.name} (${release.url}).`,
          }));
      } else {
        const overdue = (await signals.overdueTasks(trigger.projectId)).map((task) => ({
          key: `task:${task.id}:${task.due}`,
          summary: `Overdue: "${task.title}" (task ${task.id}, due ${task.due}).`,
        }));
        // What was already overdue when this was approved is not news.
        if (!state.baselined) {
          state.baselined = true;
          state.seen = overdue.map((item) => item.key).slice(-SEEN_LIMIT);
        }
        events = overdue;
      }
      delete state.problem;
    } catch (error) {
      state.problem = `Could not check ${trigger.kind}: ${(error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 200)}`;
    }
    const fresh = events.filter((event) => !state.seen.includes(event.key));
    idle.push(state);
    // While cooling down, events are left unseen and go together in a later run.
    if (!fresh.length || (state.firedAt && now - state.firedAt < trigger.cooldownMinutes * 60_000)) {
      fired.push(state);
      continue;
    }
    found.push(...fresh);
    kinds.add(trigger.kind);
    fired.push({
      ...state,
      firedAt: now,
      seen: [...state.seen, ...fresh.map((event) => event.key)].slice(-SEEN_LIMIT),
      ...(trigger.kind === 'disk-below' ? { armed: false } : {}),
    });
  }
  return {
    idle,
    fired,
    ...(found.length
      ? { event: {
          kind: kinds.size === 1 ? [...kinds][0]! : 'several',
          summary: found.slice(0, 20).map((item) => item.summary).join('\n'),
          keys: found.map((item) => item.key),
        } }
      : {}),
  };
}

const exec = promisify(execFile);

/** Published releases only. Drafts and pre-releases have not finished. */
export async function githubReleases(repository: string): Promise<Release[]> {
  const { stdout } = await exec('gh', ['api', `repos/${repository}/releases?per_page=20`], {
    cwd: homedir(),
    env: { ...process.env, PATH: GH_PATH },
    maxBuffer: 8 * 1024 * 1024,
    timeout: 30_000,
  });
  return (JSON.parse(stdout) as { id: number; tag_name: string; html_url: string; draft: boolean; prerelease: boolean; published_at: string | null }[])
    .filter((release) => !release.draft && !release.prerelease && release.published_at)
    .map((release) => ({ id: String(release.id), name: release.tag_name, url: release.html_url, publishedAt: release.published_at! }));
}

interface ApiTask {
  id: string;
  title: string;
  projectId: string | null;
  dueDate: string | null;
  dueDatePrecision?: 'date' | 'time' | null;
}

export function overdueFrom(tasks: ApiTask[], now: Date, timezone: string, projectId?: string): OverdueTask[] {
  const day = (value: Date) => value.toLocaleDateString('en-CA', { timeZone: timezone });
  return tasks
    .filter((task) => task.dueDate && (!projectId || task.projectId === projectId))
    // A date without a time is only overdue once that day has passed.
    .filter((task) => task.dueDatePrecision === 'time'
      ? Date.parse(task.dueDate!) < now.getTime()
      : task.dueDate!.slice(0, 10) < day(now))
    .map((task) => ({ id: task.id, title: task.title, due: task.dueDate! }));
}

export function computerSignals(deps: {
  history: { events(): ConnectionEvent[] };
  api: { request<T>(endpoint: string): Promise<T> };
  timezone: string;
  directory?: string;
}): TriggerSignals {
  return {
    freeBytes: () => freeDiskBytes(deps.directory ?? homedir()),
    connectionEvents: () => deps.history.events(),
    releases: githubReleases,
    overdueTasks: async (projectId) =>
      overdueFrom(await deps.api.request<ApiTask[]>('/api/tasks/today'), new Date(), deps.timezone, projectId),
  };
}
