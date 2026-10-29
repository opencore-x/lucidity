import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { RecallDocument, RecallHit } from '@lucidity/shared';

export const LocatorSchema = z.object({
  kind: z.enum(['project', 'milestone', 'task', 'comment', 'note', 'journal']),
  projectId: z.string().max(300).optional(), entityId: z.string().min(1).max(1000), parentId: z.string().max(300).optional(),
});
export type Locator = z.infer<typeof LocatorSchema>;
export const sourceId = (locator: Locator) => `live:${encodeURIComponent(JSON.stringify(locator))}`;
export function sourceLocator(id: string): Locator {
  if (!id.startsWith('live:')) throw new Error('Invalid live source.');
  return LocatorSchema.parse(JSON.parse(decodeURIComponent(id.slice(5))));
}
export function document(locator: Locator, title: string, value: unknown, recordedAt?: string): RecallDocument {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return { id: sourceId(locator), revision: createHash('sha256').update(text).digest('hex'), kind: locator.kind,
    authority: ['project', 'milestone', 'task'].includes(locator.kind) ? 'live' : 'original',
    title, text, projectId: locator.projectId, recordedAt,
    location: { entityId: locator.entityId, ...(locator.kind === 'note' || locator.kind === 'journal' ? { path: locator.entityId } : {}) } };
}
export function hit(doc: RecallDocument, terms: string[] = []): RecallHit {
  const { text, ...rest } = doc;
  const first = terms.map(t => text.toLowerCase().indexOf(t)).filter(n => n >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, first - 150);
  return { ...rest, excerpt: (start ? '… ' : '') + text.slice(start, start + 1200) + (start + 1200 < text.length ? ' …' : '') };
}
export function checked(doc: RecallDocument | undefined, revision: string) {
  if (!doc) return { status: 'unavailable' as const, message: 'This source is deleted, inaccessible or unavailable.' };
  if (doc.revision !== revision) return { status: 'changed' as const, message: 'This source changed. Search again for its current revision.' };
  return { status: 'available' as const, document: doc };
}
