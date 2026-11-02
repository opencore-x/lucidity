import * as React from 'react';
import { useFocusEffect, type Href } from 'expo-router';
import {
  AUTOMATION_TEMPLATES,
  type AutomationInput,
  type AutomationJob,
  type AutomationRun,
  type AutomationSchedule,
  type AutomationSnapshot,
  type AutomationTemplateId,
} from '@lucidity/shared';
import { useAutomationStore } from '@/stores/automationStore';
import { useComputerAvailability } from '@/stores/computerStore';

/**
 * Routes, formatting and polling for the automation screens, in a module with no platform twin.
 *
 * The screens are twins (SwiftUI on iOS, React Native on Android), and an `.android.tsx` file
 * cannot import its own base name, so anything both need lives here.
 */

export const jobRoute = (id: string) => `/automation/${encodeURIComponent(id)}` as Href;
export const editRoute = (id: string) =>
  `/automation-create?jobId=${encodeURIComponent(id)}` as Href;
export const runRoute = (id: string) => `/automation-run/${encodeURIComponent(id)}` as Href;

export const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const INTERVAL_HOURS = [1, 2, 3, 4, 6, 8, 12] as const;

export function ordinal(day: number) {
  const suffix = day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th';
  return `${day}${suffix}`;
}

export function scheduleLabel(schedule: AutomationSchedule) {
  if (schedule.frequency === 'manual') return 'Run manually';
  return `${schedule.frequency === 'weekly' ? `Every ${days[schedule.dayOfWeek]} at ${schedule.time}` : schedule.frequency === 'monthly' ? `Monthly on the ${ordinal(schedule.dayOfMonth ?? 1)} at ${schedule.time}` : schedule.frequency === 'weekdays' ? `Weekdays at ${schedule.time}` : schedule.frequency === 'daily' ? `Daily at ${schedule.time}` : `Every ${schedule.everyHours} hours`} · ${schedule.timezone}`;
}

export function useAutomationRefresh(runId?: string) {
  const availability = useComputerAvailability('getAutomations');
  const account = useAutomationStore((state) => state.account);
  const refresh = useAutomationStore((state) => state.refresh);
  useFocusEffect(
    React.useCallback(() => {
      if (!availability.canSend || !account) return;
      void refresh(runId ? { runId } : {});
      const timer = setInterval(() => void refresh(runId ? { runId } : {}), 10_000);
      return () => clearInterval(timer);
    }, [availability.canSend, account, refresh, runId])
  );
  return availability;
}

export function isPaused(job: AutomationJob, now: string | null) {
  return (
    !job.enabled ||
    (!!job.pausedUntil && Date.parse(job.pausedUntil) > Date.parse(now ?? job.updatedAt))
  );
}

/** "18:00" as the phone would write it: "6:00 PM" or "18:00". */
export function clock(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  const date = new Date();
  date.setHours(hours, minutes, 0, 0);
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Asia/Calcutta and Asia/Kolkata are the same place, so compare the wall clock, not the name. */
function sameZoneAsPhone(timezone: string) {
  try {
    const now = new Date();
    return (
      now.toLocaleString('en-US', { timeZone: timezone }) ===
      now.toLocaleString('en-US', {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      })
    );
  } catch {
    return true;
  }
}

/** The schedule in a few words. The timezone only appears when it isn't the phone's. */
export function shortSchedule(schedule: AutomationSchedule) {
  const time = clock(schedule.time);
  const base =
    schedule.frequency === 'manual'
      ? 'Manual'
      : schedule.frequency === 'daily'
        ? `Daily at ${time}`
        : schedule.frequency === 'weekdays'
          ? `Weekdays at ${time}`
          : schedule.frequency === 'weekly'
            ? `${days[schedule.dayOfWeek]}s at ${time}`
            : schedule.frequency === 'monthly'
              ? `${ordinal(schedule.dayOfMonth ?? 1)} of each month at ${time}`
              : `Every ${schedule.everyHours} h`;
  if (schedule.frequency === 'manual' || sameZoneAsPhone(schedule.timezone)) return base;
  return `${base} · ${schedule.timezone.split('/').pop()?.replaceAll('_', ' ')}`;
}

const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const daysFromToday = (date: Date) =>
  Math.round((dayStart(date).getTime() - dayStart(new Date()).getTime()) / 86_400_000);

/** A past moment, as briefly as it can be said: "5 min ago", "Yesterday 4:08 PM", "3 Sep". */
export function whenPast(iso: string) {
  const date = new Date(iso);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const offset = daysFromToday(date);
  if (offset === 0) return `${Math.floor(minutes / 60)} h ago`;
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (offset === -1) return `Yesterday ${time}`;
  if (offset > -7) return `${date.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/** For putting one of the labels above mid-sentence: "Today 9:00" becomes "today 9:00". */
export function inSentence(label: string) {
  return /^(Today|Tomorrow|Yesterday|Just now)/.test(label)
    ? label[0].toLowerCase() + label.slice(1)
    : label;
}

/** A future moment: "Today 12:00", "Tomorrow 8:00", "Sun 18:00", "3 Oct". */
export function whenNext(iso: string) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const offset = daysFromToday(date);
  if (offset <= 0) return `Today ${time}`;
  if (offset === 1) return `Tomorrow ${time}`;
  if (offset < 7) return `${date.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export type Tone = 'accent' | 'green' | 'orange' | 'red' | 'muted';

export const RUN_STATUS: Record<
  AutomationRun['status'],
  { label: string; symbol: string; tone: Tone }
> = {
  running: { label: 'Running', symbol: 'circle.dotted', tone: 'accent' },
  needs_review: { label: 'Ready to review', symbol: 'tray.full.fill', tone: 'accent' },
  approved: { label: 'Approved', symbol: 'checkmark.seal.fill', tone: 'green' },
  completed: { label: 'Completed', symbol: 'checkmark.circle.fill', tone: 'green' },
  archived: { label: 'Archived', symbol: 'archivebox', tone: 'muted' },
  skipped: { label: 'Skipped', symbol: 'forward.fill', tone: 'muted' },
  failed: { label: 'Failed', symbol: 'exclamationmark.triangle.fill', tone: 'red' },
  cancelled: { label: 'Cancelled', symbol: 'xmark.circle', tone: 'muted' },
  interrupted: { label: 'Interrupted', symbol: 'exclamationmark.circle.fill', tone: 'orange' },
};

const BUILTIN_SYMBOLS: Record<string, string> = {
  'builtin:briefing': 'sun.max',
  'builtin:weekly-review': 'calendar',
  'builtin:procurement': 'cart',
  'builtin:extraction': 'text.book.closed',
  'builtin:prune': 'trash',
};

/** A glyph for what the automation does, so a list of them can be scanned without reading. */
export function jobSymbol(job: AutomationJob) {
  if (job.kind === 'builtin') return BUILTIN_SYMBOLS[job.id] ?? 'gearshape';
  if (job.kind === 'deck-designer' || job.input?.workflow === 'ui-designer') return 'paintpalette';
  const template = job.input?.workflow === 'agent' ? job.input.template : undefined;
  if (template === 'daily-briefing') return 'sun.max';
  if (template === 'weekly-plan') return 'calendar';
  if (template === 'notes-review') return 'note.text';
  return 'sparkles';
}

type PendingRun = AutomationSnapshot['pendingRuns'][number];

/**
 * Runs waiting on the user, one entry per automation. A schedule that failed four times in a row
 * is one problem to look at, not four.
 */
export function attentionByJob(pending: PendingRun[]) {
  const groups = new Map<string, { jobId?: string; jobName: string; runs: PendingRun[] }>();
  for (const run of pending) {
    if (run.status === 'running') continue;
    const key = run.jobId ?? run.jobName;
    const group = groups.get(key) ?? { jobId: run.jobId, jobName: run.jobName, runs: [] };
    group.runs.push(run);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const latest = group.runs.reduce((a, b) =>
      Date.parse(b.startedAt) > Date.parse(a.startedAt) ? b : a
    );
    const count = (status: PendingRun['status']) =>
      group.runs.filter((run) => run.status === status).length;
    const review = count('needs_review');
    const failed = count('failed');
    const interrupted = count('interrupted');
    const detail =
      group.runs.length === 1
        ? `${RUN_STATUS[latest.status].label} · ${whenPast(latest.startedAt)}`
        : [
            review && `${review} to review`,
            failed && `${failed} failed`,
            interrupted && `${interrupted} interrupted`,
          ]
            .filter(Boolean)
            .join(' · ');
    const status = failed ? 'failed' : interrupted ? 'interrupted' : 'needs_review';
    return { ...group, latest, detail, status } as const;
  });
}

/** A new automation's settings, prefilled from the template it starts from. Saved paused. */
export function startingInput(
  template: AutomationTemplateId,
  provider: 'claude' | 'codex',
  timezone: string
): AutomationInput {
  const selected = AUTOMATION_TEMPLATES.find((entry) => entry.id === template)!;
  const common = {
    name: template === 'custom' ? '' : selected.name,
    brief: selected.brief,
    provider,
    model: 'default',
    timeoutMinutes: 10,
    maxToolCalls: 40,
    enabled: false,
    catchUp: 'skip' as const,
    schedule: {
      frequency: 'manual' as const,
      time: '10:00',
      dayOfWeek: 0,
      everyHours: 4,
      timezone,
    },
  };
  return template === 'ui-designer'
    ? {
        ...common,
        workflow: 'ui-designer',
        figmaUrl: '',
        maxDirections: 3,
        timeoutMinutes: 15,
        maxToolCalls: 60,
      }
    : {
        ...common,
        workflow: 'agent',
        template,
        sources: [...selected.sources],
        reviewRequired: true,
      };
}
