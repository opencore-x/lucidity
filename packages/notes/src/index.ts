export {
  resolveInVault,
  listNotes,
  readNote,
  writeNote,
  editNote,
  searchNotes,
  readNotesContext,
} from './vault.js';
export { openNodeJournalVault } from './journal.js';
export { privateJournalBackend } from './journal-backend.js';
export type {
  NoteSummary,
  NoteContent,
  SearchHit,
  WriteMode,
} from './vault.js';

export { saveArtifact } from './artifacts.js';
