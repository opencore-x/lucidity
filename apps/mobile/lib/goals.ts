import {
  studioLocalDate,
  goalDaysRemaining,
  type Goal,
  type GoalTimeframe,
  type GoalDetail,
} from '@lucidity/shared';

export function monthTimeframe(year: number, month: number, timeZone: string): GoalTimeframe {
  const start = new Date(Date.UTC(year, month, 1, 12));
  const end = new Date(Date.UTC(year, month + 1, 0, 12));
  return {
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
    precision: 'month',
    timeZone,
  };
}
export function goalTimeLabel(timeframe: GoalTimeframe): string {
  const date = new Date(timeframe.end + 'T12:00:00Z');
  if (timeframe.precision === 'year') return String(date.getUTCFullYear());
  if (timeframe.precision === 'quarter')
    return `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}`;
  if (timeframe.precision === 'month')
    return date.toLocaleDateString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return date.toLocaleDateString('en', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
export function goalDurationLabel(goal: Goal, now = new Date()) {
  const days = goalDaysRemaining(goal.timeframe, now);
  const end = new Date(goal.timeframe.end + 'T12:00:00Z').toLocaleDateString('en', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const today = studioLocalDate(now, goal.timeframe.timeZone);
  if (goal.timeframe.start > today) return `Starts ${goal.timeframe.start} · Ends ${end}`;
  if (goal.status === 'completed') return `Completed · Target ${end}`;
  return `${days === 0 ? 'Target is today' : days < 0 ? `${Math.abs(days)} ${days === -1 ? 'day' : 'days'} past target` : `${days} ${days === 1 ? 'day' : 'days'} left`} · Ends ${end}`;
}
export function goalCardObservation(detail: GoalDetail, now = new Date()) {
  const check = detail.checks.find((item) => item.cadence === 'daily');
  const state = detail.goal.status;
  if (state !== 'active')
    return {
      label: state === 'completed' ? 'Completed' : state === 'archived' ? 'Archived' : 'Paused',
      summary:
        state === 'completed'
          ? 'You marked this goal complete. Your progress is saved.'
          : 'Quiet checks are paused. Your history is here.',
      check,
      moving: false,
    };
  if (!detail.goal.tracking)
    return {
      label: 'Tracking paused',
      summary: 'Turn on quiet checks whenever you’re ready.',
      check,
      moving: false,
    };
  if (!check)
    return {
      label: 'Getting started',
      summary: 'Lucid will look for related work on your connected computer.',
      check,
      moving: false,
    };
  if (now.getTime() - Date.parse(check.checkedAt) > 48 * 3600_000)
    return { label: 'Waiting for a check', summary: check.summary, check, moving: false };
  return {
    label:
      check.signal === 'moving'
        ? 'Moving forward'
        : check.signal === 'unknown'
          ? 'More context needed'
          : 'Taking stock',
    summary: check.summary,
    check,
    moving: check.signal === 'moving',
  };
}
