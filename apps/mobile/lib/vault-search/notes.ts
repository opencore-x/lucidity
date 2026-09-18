import { notesBackend } from '../notes';
import { localSearchIndex } from './storage';
import { NotesSearchController } from './notes-controller';

export const notesSearch = new NotesSearchController(notesBackend, localSearchIndex);
