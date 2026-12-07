import { createHash } from 'node:crypto';

/** SHA-256 of the whole file, the same revision note citations carry. */
export function noteRevision(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}
