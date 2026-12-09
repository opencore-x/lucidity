export {
  resolveInVault,
  listNotes,
  readNote,
  writeNote,
  editNote,
  searchNotes,
  readNotesContext,
  listNoteChanges,
  readNoteChange,
  undoNoteChange,
} from './vault.js';
export { noteRevision } from './revision.js';
export { notePart } from './sections.js';
export type { NotePart, NoteRange } from './sections.js';
export { openNodeJournalVault } from './journal.js';
export { privateJournalBackend } from './journal-backend.js';
export type {
  NoteSummary,
  NoteContent,
  SearchHit,
  WriteMode,
  WriteOptions,
  NoteWrite,
  NoteChange,
} from './vault.js';

export { saveArtifact } from './artifacts.js';
