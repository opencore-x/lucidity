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

type Measured = { startedAt: string; data: AutomationRunData };

/** The runs of one series side by side, and what they add up to. */
export function compareRuns(runs: Measured[], timezone: string, final: boolean): string {
  const day = (value: string) =>
    new Date(value).toLocaleString('en-GB', { timeZone: timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const names = [...new Set(runs.flatMap((run) => Object.keys(run.data.script?.values ?? {})))].slice(0, 6);
  const cell = (value: string | number | undefined) => String(value ?? 'n/a').replace(/\|/g, '/').replace(/\n/g, ' ');
  const columns: [string, (data: AutomationRunData) => string | number | undefined][] = [];
  if (runs.some((run) => run.data.connection))
    columns.push(
      ['Drops', (data) => data.connection?.drops],
      ['Down', (data) => data.connection && duration(data.connection.downSeconds)],
      ['Longest', (data) => data.connection && duration(data.connection.longestSeconds)],
      ['Unknown', (data) => data.connection && duration(data.connection.unknownSeconds)],
    );
  if (runs.some((run) => run.data.disk))
    columns.push(['Free disk', (data) => data.disk && formatSpace(data.disk.freeBytes)]);
  for (const name of names) columns.push([name, (data) => data.script?.values?.[name]]);
  if (!columns.length) return '';
  const row = (cells: (string | number | undefined)[]) => `| ${cells.map(cell).join(' | ')} |`;
  const lines = [
    row(['Run', ...columns.map(([title]) => title)]),
    row(['---', ...columns.map(() => '---')]),
    ...runs.map((run) => row([day(run.startedAt), ...columns.map(([, value]) => value(run.data))])),
  ];
  if (!final) return lines.join('\n');
  const verdict = [`**Verdict over ${runs.length} ${runs.length === 1 ? 'run' : 'runs'}**`];
  const links = runs.flatMap((run) => (run.data.connection ? [{ at: run.startedAt, ...run.data.connection }] : []));
  if (links.length) {
    const sum = (key: 'drops' | 'downSeconds' | 'unknownSeconds') => links.reduce((total, link) => total + link[key], 0);
    const ranked = [...links].sort((a, b) => a.downSeconds - b.downSeconds || a.drops - b.drops);
    verdict.push(sum('drops')
      ? `- ${sum('drops')} connection drops, ${duration(sum('downSeconds'))} down in total.`
      : '- No connection drops were recorded.');
    if (links.length > 1 && sum('drops'))
      verdict.push(`- Worst: ${day(ranked.at(-1)!.at)} (${ranked.at(-1)!.drops} drops). Best: ${day(ranked[0]!.at)} (${ranked[0]!.drops} drops).`);
    if (sum('unknownSeconds'))
      verdict.push(`- ${duration(sum('unknownSeconds'))} could not be judged, so treat this as incomplete.`);
  }
  const disks = runs.flatMap((run) => (run.data.disk ? [run.data.disk.freeBytes] : []));
  if (disks.length > 1)
    verdict.push(`- Free disk went from ${formatSpace(disks[0]!)} to ${formatSpace(disks.at(-1)!)}.`);
  for (const name of names) {
    const values = runs.flatMap((run) => {
      const value = run.data.script?.values?.[name];
      return typeof value === 'number' ? [value] : [];
    });
    if (values.length > 1)
      verdict.push(`- ${name}: ${values[0]} to ${values.at(-1)}, lowest ${Math.min(...values)}, highest ${Math.max(...values)}.`);
  }
  return [...lines, '', ...verdict].join('\n');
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
