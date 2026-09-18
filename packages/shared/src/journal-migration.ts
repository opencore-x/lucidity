import {
  JournalVault,
  JournalVaultError,
  type JournalLegacySnapshot,
} from './journal-vault.js';

export interface JournalStorageStatus {
  userId: string;
  mode: 'server' | 'migrating' | 'private';
  migrationId: string | null;
  vaultReceipt: string | null;
  canMigrate?: boolean;
  hostedPurgedAt?: string | null;
}
export interface JournalMigrationApi {
  begin(): Promise<JournalStorageStatus>;
  page(
    entity: keyof JournalLegacySnapshot,
    migrationId: string,
    after?: string,
  ): Promise<{ items: unknown[]; next: string | null }>;
  manifest(): Promise<{
    migrationId: string;
    digest: string;
    counts: Record<string, number>;
  }>;
  complete(receipt: {
    migrationId: string;
    sourceDigest: string;
    vaultDigest: string;
  }): Promise<JournalStorageStatus>;
}
const entities: (keyof JournalLegacySnapshot)[] = [
  'days',
  'segments',
  'observations',
  'extractions',
  'proposals',
];

/** No deletion endpoint. Only verified files can become the canonical Journal. */
export async function migrateJournal(
  api: JournalMigrationApi,
  vault: JournalVault,
  hash: (text: string) => Promise<string>,
  progress: (text: string) => void = () => {},
  beforeCutover?: (vault: JournalVault) => Promise<void>,
) {
  // Verify the destination before stopping hosted writes.
  await vault.refresh();
  progress('Preparing your Journal…');
  const storage = await api.begin();
  if (storage.userId !== vault.owner || !storage.migrationId)
    throw new Error('Journal migration account mismatch.');
  if (storage.mode === 'private') {
    const activation = vault.activation();
    if (
      activation?.kind === 'activation' &&
      activation.id === storage.migrationId &&
      activation.vaultDigest === storage.vaultReceipt
    ) {
      await beforeCutover?.(vault);
      return storage;
    }
    throw new JournalVaultError(
      'unavailable',
      'Journal already uses iCloud. Its files are still arriving on this device; original hosted records have not been imported again.',
    );
  }
  const snapshot: JournalLegacySnapshot = {
    days: [],
    segments: [],
    observations: [],
    extractions: [],
    proposals: [],
  };
  const digestParts: string[] = [];
  for (const entity of entities) {
    digestParts.push(entity + '\n');
    let after: string | undefined;
    const seen = new Set<string>();
    do {
      const page = await api.page(entity, storage.migrationId, after);
      (snapshot[entity] as unknown[]).push(...page.items);
      for (const item of page.items)
        digestParts.push(JSON.stringify(item) + '\n');
      if (page.next && seen.has(page.next))
        throw new Error('Journal export cursor did not advance.');
      if (page.next) seen.add(page.next);
      after = page.next ?? undefined;
      progress(`Copying Journal history… ${snapshot.segments.length} captures`);
    } while (after);
  }
  const sourceDigest = await hash(digestParts.join(''));
  const manifest = await api.manifest();
  if (
    manifest.migrationId !== storage.migrationId ||
    manifest.digest !== sourceDigest ||
    entities.some(
      (entity) => manifest.counts[entity] !== snapshot[entity].length,
    )
  )
    throw new Error(
      'Journal export verification failed. Original history is preserved.',
    );
  progress('Verifying the files in your vault…');
  const receipt = await vault.importLegacy(snapshot);
  await beforeCutover?.(vault);
  // File first, server switch second. If the response is lost, the activation file
  // permits an idempotent retry; another device never imports stale hosted copies.
  await vault.activate(
    storage.migrationId,
    sourceDigest,
    receipt.vaultDigest,
    receipt.files,
  );
  const completed = await api.complete({
    migrationId: storage.migrationId,
    sourceDigest,
    vaultDigest: receipt.vaultDigest,
  });
  if (
    completed.mode !== 'private' ||
    completed.vaultReceipt !== receipt.vaultDigest
  )
    throw new Error(
      'Journal cutover is not confirmed. Retry to finish; original records are preserved.',
    );
  return completed;
}
