import { z } from 'zod';
import { parseFrontmatter } from './notes.js';

/** The UUID travels with the note when it is renamed or moved in the private vault. */
export function goalNoteId(content: string): string | null {
  const parsed = z.uuid().safeParse(parseFrontmatter(content).data.lucidity_id);
  return parsed.success ? parsed.data : null;
}
export function withGoalNoteId(content: string, id: string): string {
  z.uuid().parse(id);
  const existing = goalNoteId(content);
  if (existing) {
    if (existing !== id) throw new Error('This note already has a different identity. Reload it.');
    return content;
  }
  if (content.startsWith('---')) {
    const open = /^---[ \t]*\r?\n/.exec(content);
    if (!open || !/^---[ \t]*(?:\r?\n|$)/m.test(content.slice(open[0].length)) || /^lucidity_id\s*:/m.test(content))
      throw new Error('Fix the note’s frontmatter before linking it.');
    return open[0] + `lucidity_id: ${id}\n` + content.slice(open[0].length);
  }
  return `---\nlucidity_id: ${id}\n---\n${content}`;
}
