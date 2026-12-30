import { CONNECTION_HISTORY_DAYS, type ConnectionHealth } from '@lucidity/shared';

export type Hour = {
  start: number; end: number; observed: number; downtime: number; drops: number; longest: number;
  inactive: boolean; causes: string[];
};

function covered(intervals: { start: number; end: number }[]) {
  let total = 0, last = -Infinity;
  for (const { start, end } of intervals.sort((a, b) => a.start - b.start)) {
    if (end <= last) continue;
    total += end - Math.max(start, last);
    last = end;
  }
  return total;
}

const causeNames = {
  unknown: 'Unknown cause', sleep: 'Computer inactive', 'daemon-restart': 'Agent restart', 'server-restart': 'Relay restart',
};

export function connectionHours(report: ConnectionHealth | undefined, now: number): Hour[][] {
  const history = report?.history;
  return Array.from({ length: CONNECTION_HISTORY_DAYS }, (_, day) => {
    const date = new Date(now);
    date.setDate(date.getDate() - CONNECTION_HISTORY_DAYS + 1 + day);
    return Array.from({ length: 24 }, (_unused, hour) => {
      const begin = new Date(date);
      const endDate = new Date(date);
      const start = begin.setHours(hour, 0, 0, 0);
      const end = endDate.setHours(hour + 1, 0, 0, 0);
      const from = Math.max(start, history?.observedFrom ?? Infinity);
      const to = Math.min(end, report?.sampledAt ?? 0, now);
      const cell: Hour = { start, end, observed: 0, downtime: 0, drops: 0, longest: 0, inactive: false, causes: [] };
      // A skipped local hour has no observations. A repeated hour spans both occurrences.
      if (!history || end <= start || to <= from) return cell;
      const segments = history.outages.filter(outage => outage.start < to && outage.end > from)
        .map(outage => ({ ...outage, start: Math.max(from, outage.start), end: Math.min(to, outage.end),
          beganHere: outage.start >= from }));
      const drops = segments.filter(segment => segment.drop);
      const downtime = covered(segments);
      return { ...cell, observed: to - from, downtime, drops: drops.filter(drop => drop.beganHere).length,
        longest: Math.max(0, ...drops.map(drop => drop.end - drop.start)),
        inactive: downtime > 0 && covered(segments.filter(segment => segment.cause === 'sleep')) === downtime,
        causes: [...new Set(segments.map(segment => causeNames[segment.cause]))] };
    });
  });
}

export function readingLevel(hour: Hour) {
  if (!hour.observed) return 'missing';
  if (hour.inactive) return 'inactive';
  if (!hour.downtime) return 'stable';
  const fraction = hour.downtime / hour.observed;
  return fraction < .05 ? 'low' : fraction < .25 ? 'medium' : fraction < .6 ? 'high' : 'severe';
}
