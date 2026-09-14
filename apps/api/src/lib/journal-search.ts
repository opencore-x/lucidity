import { z } from 'zod';

export const JournalSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(20).default(10),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

/** Keep the match visible even when it occurs near the end of a long capture. */
export function journalSearchExcerpt(
  transcript: string,
  query: string,
): string {
  const match = transcript.toLowerCase().indexOf(query.toLowerCase());
  const start = Math.max(0, match - 200);
  const end = Math.min(transcript.length, start + 1200);
  return `${start > 0 ? '…' : ''}${transcript.slice(start, end)}${end < transcript.length ? '…' : ''}`;
}
