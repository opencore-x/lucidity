export type ICloudVaultModuleEvents = {
  onChange: (params: { reason: 'files' | 'account' }) => void;
};

export type VaultEntry = {
  path: string;
  modifiedAt: number;
  downloaded: boolean;
  uploaded: boolean;
  uploadError?: boolean;
  hasConflicts: boolean;
  size?: number;
};

export type VaultImportResult = { entry?: VaultEntry; error?: string };

export type VaultNote = VaultEntry & {
  content: string;
  revision: string;
};

export type ArtifactPreview = { path: string; uri: string; thumbnailUri?: string };
