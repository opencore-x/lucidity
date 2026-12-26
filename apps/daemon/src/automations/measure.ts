/** The readings an approved automation takes about this computer, and how they read as text. */
import { statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import type { AutomationRunData } from '@lucidity/shared';
import { summarizeConnection, type ConnectionHistory } from '../connectionHistory.js';
import { formatSpace } from '../diskSpace.js';

export type ReadComputer = (kinds: readonly string[], from: number, to: number) => Promise<AutomationRunData>;

export function createComputerReader(deps: {
  history: Pick<ConnectionHistory, 'events'>;
  openRuns: () => { running: number; queued: number };
  version: string;
  directory?: string;
}): ReadComputer {
  return async (kinds, from, to) => {
    const data: AutomationRunData = {};
    const events = kinds.includes('connection') || kinds.includes('daemon') ? deps.history.events() : [];
    if (kinds.includes('connection')) data.connection = summarizeConnection(events, from, to);
    if (kinds.includes('disk')) {
      const stats = await statfs(deps.directory ?? homedir());
      data.disk = { freeBytes: stats.bavail * stats.bsize, totalBytes: stats.blocks * stats.bsize };
    }
    if (kinds.includes('daemon')) {
      const within = events.filter((event) => event.at > from && event.at <= to);
      data.daemon = {
        version: deps.version,
        uptimeSeconds: Math.round(process.uptime()),
        starts: within.filter((event) => event.kind === 'start').length,
        unexpectedStops: within.filter((event) => event.kind === 'gap').length,
        ...deps.openRuns(),
      };
    }
    return data;
  };
}

export function duration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

/** Written by code, so it stays right even when no model is available to explain it. */
export function reportReadings(data: AutomationRunData, timezone: string): string {
  const time = (value: string) =>
    new Date(value).toLocaleString('en-GB', { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' });
  const lines: string[] = [];
  if (data.window) lines.push(`Measured from ${time(data.window.from)} to ${time(data.window.to)} (${timezone}).`);
  const link = data.connection;
  if (link) {
    lines.push(`- Connection drops: ${link.drops}, ${duration(link.downSeconds)} down, longest ${duration(link.longestSeconds)}.`);
    lines.push(`- Not counted as drops: ${link.daemonRestarts} daemon restarts, ${link.serverRestarts} server restarts, ${link.sleeps} times asleep.`);
    if (link.unknownSeconds)
      lines.push(`- Unknown: ${duration(link.unknownSeconds)} where nothing was recorded or the cause is unclear.`);
  }
  if (data.disk) lines.push(`- Disk: ${formatSpace(data.disk.freeBytes)} free of ${formatSpace(data.disk.totalBytes)}.`);
  const daemon = data.daemon;
  if (daemon)
    lines.push(`- Lucidity ${daemon.version}, up ${duration(daemon.uptimeSeconds)}, ${daemon.starts} starts (${daemon.unexpectedStops} after an unexpected stop), ${daemon.running} turns working, ${daemon.queued} waiting.`);
  if (data.script) lines.push('', 'Script output:', '', '```', data.script.output.slice(-2000).trimEnd(), '```');
  return lines.join('\n');
}
