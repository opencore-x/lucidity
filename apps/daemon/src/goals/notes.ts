import { randomUUID } from 'node:crypto';
import { listNotes, readNote, editNote, writeNote } from '@lucidity/notes';
import {
  goalNoteId,
  withGoalNoteId,
  type GoalCandidate,
} from '@lucidity/shared';

export interface GoalNote extends GoalCandidate {
  kind: 'note';
  path: string;
  content: string;
}
export interface GoalNotes {
  list(): { notes: GoalNote[]; complete: boolean };
  link(note: GoalNote): void;
  read(id: string): GoalNote;
  saveDraft(id: string, markdown: string): void;
}

/** Paths and note text never leave this computer for the hosted Goals API. */
export function createGoalNotes(
  root: string | undefined,
): GoalNotes | undefined {
  if (!root) return undefined;
  function scan() {
    const summaries = listNotes(root!, { limit: 2001 });
    const notes: GoalNote[] = [];
    let complete = summaries.length <= 2000;
    for (const summary of summaries.slice(0, 2000)) {
      try {
        const note = readNote(root!, summary.path);
        notes.push({
          kind: 'note',
          id: goalNoteId(note.content) ?? randomUUID(),
          path: note.path,
          content: note.content,
          title: note.title,
          description: note.body.slice(0, 2000),
          updatedAt: note.mtime,
          status: null,
          projectId: null,
        });
      } catch {
        complete = false;
      }
    }
    const counts = new Map<string, number>();
    notes.forEach((note) =>
      counts.set(note.id, (counts.get(note.id) ?? 0) + 1),
    );
    if ([...counts.values()].some((count) => count > 1)) complete = false;
    return {
      notes: notes.filter((note) => counts.get(note.id) === 1),
      complete,
    };
  }
  return {
    list: scan,
    link(note) {
      const current = readNote(root, note.path);
      if (current.content !== note.content)
        throw new Error('The note changed during linking. Try again.');
      const next = withGoalNoteId(current.content, note.id);
      if (next !== current.content) {
        if (!current.content)
          throw new Error('Write something in this note before linking it.');
        editNote(root, note.path, current.content, next);
      }
    },
    read(id) {
      const note = scan().notes.find((item) => goalNoteId(item.content) === id);
      if (!note)
        throw new Error('The linked note is not available in this vault.');
      return note;
    },
    saveDraft(id, markdown) {
      const content = withGoalNoteId(markdown, id);
      const path = `Goals/Draft-${id}.md`;
      try {
        writeNote(root, path, content, 'create');
      } catch (error) {
        // Idempotent retry of our own exact output; never overwrite a user's edits.
        if (readNote(root, path).content !== content) throw error;
      }
    },
  };
}
