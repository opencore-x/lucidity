import { proposals, sql } from '@lucidity/db';

/** Journal suggestions live in the private vault; hosted task-move suggestions remain separate. */
export const nonJournalProposal = sql`(${proposals.observationId} is null and ${proposals.source} not like 'extractor-%')`;
