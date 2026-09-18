import { NativeModule, requireOptionalNativeModule } from 'expo';

import type {
  ICloudVaultModuleEvents,
  VaultEntry,
  VaultNote,
  VaultImportResult,
} from './ICloudVault.types';

declare class ICloudVaultModule extends NativeModule<ICloudVaultModuleEvents> {
  list(limit: number): Promise<VaultEntry[]>;
  listDocuments(): Promise<VaultEntry[]>;
  scope(): Promise<string>;
  requestDownloads(paths: string[]): Promise<boolean>;
  importDocuments(folder: string): Promise<VaultImportResult[]>;
  presentDocument(path: string, share: boolean): Promise<void>;
  read(path: string): Promise<VaultNote>;
  remove(path: string, revision: string): Promise<boolean>;
  writeScoped(scope: string, path: string, content: string): Promise<VaultEntry>;
  removeScoped(scope: string, path: string, revision: string): Promise<boolean>;
  write(
    path: string,
    content: string,
    mode: 'create' | 'append' | 'overwrite',
    revision: string | null
  ): Promise<VaultEntry & { revision: string }>;
}

// Older installed binaries and Android must still be able to import the notes
// facade. An enabled iCloud backend fails explicitly if native code is missing.
export default requireOptionalNativeModule<ICloudVaultModule>('ICloudVault');
