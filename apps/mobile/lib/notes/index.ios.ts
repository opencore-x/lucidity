import Constants from 'expo-constants';
import ICloudVault from '../../modules/icloud-vault';
import { createICloudBackend } from './createICloudBackend';
import { sandboxBackend } from './sandboxBackend';
import type { NotesBackend } from './types';

// Never fall back on an iCloud error: that would create two divergent vaults.
// Existing sandbox files remain untouched during the device validation rollout.
export const notesBackend: NotesBackend =
  Constants.expoConfig?.extra?.notesStorage === 'icloud'
    ? createICloudBackend(ICloudVault)
    : sandboxBackend;

export type { NotesBackend, NoteSummary, NoteContent, SearchHit, WriteMode, VaultFile, VaultImportResult } from './types';
