import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AutomationStore } from './store.js';

/** Deterministic IDs make importing the existing JSONL log safe across restarts. */
export function importJobHistory(store: AutomationStore, directory: string) {
  if (!existsSync(directory)) return;
  const marker = join(store.directory, 'legacy-history-imported');
  if (existsSync(marker)) return;
  const known = new Set(store.runs().map((run) => run.id));
  const jobs = store.jobs();
  for (const file of readdirSync(directory)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name))
    .sort()
    .slice(-30)) {
    for (const line of readFileSync(join(directory, file), 'utf8').split(
      '\n',
    )) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line);
        const job = jobs.find((job) => job.id === `builtin:${row.job}`);
        if (
          !job ||
          !Number.isFinite(Date.parse(row.startedAt)) ||
          !Number.isFinite(Date.parse(row.finishedAt))
        )
          continue;
        const time = Date.parse(row.startedAt).toString(16).padStart(12, '0');
        const hash = createHash('sha256').update(line).digest('hex');
        const id = `${time.slice(0, 8)}-${time.slice(8)}-7${hash.slice(0, 3)}-8${hash.slice(3, 6)}-${hash.slice(6, 18)}`;
        if (known.has(id)) continue;
        store.saveRun({
          id,
          jobId: job.id,
          jobName: job.name,
          stage: 'builtin',
          trigger: 'scheduled',
          status: row.status === 'success' ? 'completed' : 'failed',
          startedAt: row.startedAt,
          finishedAt: row.finishedAt,
          durationMs: row.durationMs,
          costUsd: row.costUsd,
          sessionId: row.sessionId,
          summary:
            'Imported from the existing job history. Full output is in the computer’s daemon log.',
          error: row.error,
          directions: [],
          feedback: [],
        });
        known.add(id);
      } catch {
        /* Ignore malformed legacy lines; the original JSONL remains intact. */
      }
    }
  }
  writeFileSync(marker, new Date().toISOString(), { mode: 0o600 });
}
