import {
  JournalVaultError,
  type JournalStorageStatus,
  type JournalVault,
} from '@lucidity/shared';
import { openNodeJournalVault } from './journal.js';
const opened = new Map<string, Promise<JournalVault>>();
/** Metadata chooses the backend. An unavailable private vault never falls back to hosted content. */
export async function privateJournalBackend(
  request: <T>(path: string) => Promise<T>,
  root?: string,
  uuid?: () => string,
): Promise<JournalVault | undefined> {
  const status = await request<JournalStorageStatus>('/api/journal/storage');
  if (status.mode === 'server') return undefined;
  if (status.mode === 'migrating')
    throw new JournalVaultError(
      'unavailable',
      'Journal migration is still in progress on the phone.',
    );
  if (!root)
    throw new JournalVaultError(
      'unavailable',
      'Connect this computer to the Lucidity iCloud folder to read private Journal.',
    );
  const key = JSON.stringify([root, status.userId, !!uuid]);
  if (!opened.has(key))
    opened.set(
      key,
      openNodeJournalVault(root, status.userId, { uuid }).catch((error) => {
        opened.delete(key);
        throw error;
      }),
    );
  const vault = await opened.get(key)!;
  try {
    await vault.refresh();
  } catch (error) {
    opened.delete(key);
    throw error;
  }
  const activation = vault.activation();
  if (
    activation?.kind !== 'activation' ||
    activation.id !== status.migrationId ||
    activation.vaultDigest !== status.vaultReceipt
  )
    throw new JournalVaultError(
      'unavailable',
      'The private Journal files have not arrived in this computer’s connected vault.',
    );
  return vault;
}
