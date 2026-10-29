import { z } from 'zod';
import { RecallReadResultSchema, type RecallCommand, type RecallResponse, type RecallDocument } from '@lucidity/shared';

const link = z.object({ id: z.string().min(1).max(4000), revision: z.string().min(1).max(100),
  computer: z.string().uuid(), owner: z.string().regex(/^[a-f0-9]{64}$/) });
export type RecallLink = z.infer<typeof link>;
export function parseRecallLink(value: unknown): RecallLink | undefined { const parsed = link.safeParse(value); return parsed.success ? parsed.data : undefined; }
/** A shared daemon cannot know which app variant rendered the answer. Keep citations in that app. */
export function recallMarkdown(content: string, scheme: string | string[] | undefined): string {
  const target = Array.isArray(scheme) ? scheme[0] : scheme;
  if (target !== 'lucidity-dev') return content;
  return content.replace(/lucidity:\/\/recall\/source\?[^\s)]+/g, url => {
    try { return parseRecallLink(Object.fromEntries(new URL(url).searchParams)) ? url.replace('lucidity:', 'lucidity-dev:') : url; }
    catch { return url; }
  });
}
export async function readRecallSource(source: RecallLink, offset: number, sameScope: () => boolean,
  send: (command: RecallCommand) => Promise<RecallResponse>) {
  if (!sameScope()) throw new Error('Reconnect the original account and computer to read this source.');
  const result = await send({ action: 'read', id: source.id, revision: source.revision, owner: source.owner, offset });
  if (!sameScope()) throw new Error('The account or computer changed. Reopen the source.');
  return RecallReadResultSchema.parse(result);
}

/** Present live fields and original words without exposing internal transport fields. */
export function sourceDisplayText(doc: RecallDocument): string {
  if (['message', 'note', 'topic', 'memory'].includes(doc.kind)) return doc.text;
  try {
    const row = JSON.parse(doc.text);
    if (doc.kind === 'journal') return row.transcript;
    if (doc.kind === 'comment') return [row.authorName, row.content].filter(Boolean).join('\n\n');
    const status: Record<string, string> = { pending: 'Pending', in_progress: 'In progress', completed: 'Completed', blocked: 'Blocked', deferred: 'Deferred' };
    return [row.name ?? row.title, row.status ? `Status: ${status[row.status] ?? row.status}` : '',
      row.assignee?.name ? `Assigned to ${row.assignee.name}` : '', row.dueDate ? `Due ${new Date(row.dueDate).toLocaleDateString()}` : '', row.description]
      .filter(Boolean).join('\n\n');
  } catch { return doc.text; } // Long records become structured once their remaining pages arrive.
}
