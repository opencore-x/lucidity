import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  journalStorageState,
  journalDays,
  journalSegments,
  journalObservations,
  journalSegmentExtractions,
  proposals,
  eq,
  and,
  gt,
  asc,
  sql,
} from '@lucidity/db';
import { db } from './db.js';

export const JournalExportEntity = z.enum([
  'days',
  'segments',
  'observations',
  'extractions',
  'proposals',
]);
export type JournalExportEntity = z.infer<typeof JournalExportEntity>;
export const isJournalProposal = sql`(${proposals.observationId} is not null or ${proposals.source} like 'extractor-%')`;
export const nonJournalProposal = sql`(${proposals.observationId} is null and ${proposals.source} not like 'extractor-%')`;
let installed: Promise<boolean> | undefined;
export function journalStorageInstalled() {
  return (installed ??= db
    .execute(
      sql`select to_regclass('public.journal_storage') is not null as installed`,
    )
    .then((result) => Boolean(result.rows[0]?.installed)));
}

export async function journalStorage(userId: string) {
  if (!(await journalStorageInstalled()))
    return { mode: 'server', migrationId: null, vaultReceipt: null };
  const [row] = await db
    .select({
      mode: journalStorageState.mode,
      migrationId: journalStorageState.migrationId,
      vaultReceipt: journalStorageState.vaultReceipt,
      hostedPurgedAt: journalStorageState.hostedPurgedAt,
    })
    .from(journalStorageState)
    .where(eq(journalStorageState.userId, userId));
  return row ?? { mode: 'server', migrationId: null, vaultReceipt: null };
}

export async function exportJournalPage(
  userId: string,
  entity: JournalExportEntity,
  after?: string,
) {
  const table = {
    days: journalDays,
    segments: journalSegments,
    observations: journalObservations,
    extractions: journalSegmentExtractions,
    proposals,
  }[entity];
  const id =
    entity === 'extractions'
      ? journalSegmentExtractions.segmentId
      : (table as typeof journalDays).id;
  const rows = await db
    .select()
    .from(table)
    .where(
      and(
        eq(table.userId, userId),
        after ? gt(id, after) : undefined,
        entity === 'proposals' ? isJournalProposal : undefined,
      ),
    )
    .orderBy(asc(id))
    .limit(50);
  const last = rows.at(-1) as { id?: string; segmentId?: string } | undefined;
  return {
    items: rows,
    next:
      rows.length === 50
        ? entity === 'extractions'
          ? last!.segmentId!
          : last!.id!
        : null,
  };
}

/** Same stable wire representation as response.json(); no transcript is logged. */
export async function journalExportManifest(userId: string) {
  const hash = createHash('sha256');
  const counts: Record<string, number> = {};
  for (const entity of JournalExportEntity.options) {
    hash.update(entity + '\n');
    counts[entity] = 0;
    let after: string | undefined;
    do {
      const page = await exportJournalPage(userId, entity, after);
      for (const row of page.items) hash.update(JSON.stringify(row) + '\n');
      counts[entity] += page.items.length;
      after = page.next ?? undefined;
    } while (after);
  }
  return { digest: hash.digest('hex'), counts };
}
