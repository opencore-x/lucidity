import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { uuidv7 } from 'uuidv7';
import { JournalVault, JournalVaultError, type JournalFiles } from '@lucidity/shared';
import NativeVault from '@/modules/icloud-vault';
import { localSearchIndex } from '@/lib/vault-search/storage';

export const journalHash = (text: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
export async function openJournalVault(owner: string) {
  const native = NativeVault;
  if (Platform.OS !== 'ios' || !native?.writeScoped || !native?.removeScoped)
    throw new JournalVaultError(
      'unavailable',
      'Private Journal needs the latest Lucidity build on an Apple device with iCloud Drive enabled.'
    );
  const scope = await native.scope();
  const files: JournalFiles = {
    scope: async () => {
      const current = await native.scope();
      if (current !== scope)
        throw new JournalVaultError(
          'changed',
          'The iCloud account changed. Reopen Journal to connect it.'
        );
      return current;
    },
    list: async () =>
      (await native.listDocuments()).map((file) => ({
        path: file.path,
        fingerprint: JSON.stringify([
          file.modifiedAt,
          file.size,
          file.hasConflicts,
          file.downloaded,
        ]),
        downloaded: file.downloaded,
        uploaded: file.uploaded,
        conflicted: file.hasConflicts,
      })),
    read: async (path) => {
      try {
        return (await native.read(path)).content;
      } catch (error) {
        if ((error as { code?: string }).code === 'ERR_VAULT_DOWNLOADING')
          throw new JournalVaultError('unavailable', 'Some Journal files are still downloading.');
        throw error;
      }
    },
    create: async (path, content) => {
      await native.writeScoped(scope, path, content);
    },
    remove: async (path, expected) => {
      const current = await native.read(path);
      if (current.content !== expected)
        throw new JournalVaultError(
          'changed',
          'This Journal file changed before it could be removed.'
        );
      await native.removeScoped(scope, path, current.revision);
    },
    requestDownloads: async (paths) => {
      await native.requestDownloads(paths);
    },
    hash: journalHash,
    uuid: uuidv7,
  };
  return new JournalVault(owner, files, localSearchIndex);
}
