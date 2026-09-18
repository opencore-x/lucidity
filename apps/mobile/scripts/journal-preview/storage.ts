import * as FileSystem from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';
import { uuidv7 } from 'uuidv7';
import {
  JournalVault,
  type JournalMigrationApi,
  type JournalStorageStatus,
  type JournalLegacySnapshot,
} from '@lucidity/shared';
import { localSearchIndex } from '../../lib/vault-search/storage';
import { localDateOf } from '../../lib/localDate';

export const owner = '0199628e-e4d0-7000-8000-000000000099';
const segmentId = '0199628e-e4d0-7000-8000-000000000098';
const root = FileSystem.cacheDirectory + 'synthetic-journal-ui/';
export const journalHash = (text: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
let status: JournalStorageStatus = {
  userId: owner,
  mode: 'server',
  migrationId: null,
  vaultReceipt: null,
  canMigrate: true,
};
let vault: JournalVault;
const at = new Date('2026-09-18T09:00:00Z');
const day = {
  id: segmentId,
  userId: owner,
  localDate: localDateOf(new Date()),
  timeZone: 'Asia/Kolkata',
  createdAt: at,
  updatedAt: at,
};
const segment = {
  id: segmentId,
  userId: owner,
  dayId: day.id,
  capturedAt: at,
  transcript: 'Remember the quiet Kyoto morning. Keep this Journal history private.',
  correctedTranscript: null,
  source: 'typed' as const,
  durationMs: null,
  engine: null,
  createdAt: at,
  updatedAt: at,
};
const snapshot: JournalLegacySnapshot = {
  days: [day],
  segments: [segment],
  observations: [],
  extractions: [],
  proposals: [],
};
export async function resetFixture() {
  await FileSystem.deleteAsync(root, { idempotent: true });
  await FileSystem.makeDirectoryAsync(root, { intermediates: true });
  await FileSystem.deleteAsync(FileSystem.documentDirectory + `journal-recovery/${owner}/`, {
    idempotent: true,
  });
  status = {
    userId: owner,
    mode: 'server',
    migrationId: null,
    vaultReceipt: null,
    canMigrate: true,
  };
  const scope = await journalHash('synthetic-journal-ui');
  vault = new JournalVault(
    owner,
    {
      uuid: uuidv7,
      hash: journalHash,
      scope: async () => scope,
      list: async () => {
        const names = await FileSystem.readDirectoryAsync(root);
        return Promise.all(
          names.map(async (name) => ({
            path: decodeURIComponent(name),
            fingerprint: await journalHash(await FileSystem.readAsStringAsync(root + name)),
            downloaded: true,
            uploaded: true,
          }))
        );
      },
      read: (path) => FileSystem.readAsStringAsync(root + encodeURIComponent(path)),
      create: async (path, text) => {
        const file = root + encodeURIComponent(path);
        if ((await FileSystem.getInfoAsync(file)).exists) throw Error('exists');
        await FileSystem.writeAsStringAsync(file, text);
      },
      remove: async (path, expected) => {
        const file = root + encodeURIComponent(path);
        if ((await FileSystem.readAsStringAsync(file)) !== expected) throw Error('changed');
        await FileSystem.deleteAsync(file);
      },
    },
    localSearchIndex
  );
}
export const openJournalVault = async () => vault;
export const journalStorageApi = {
  status: async () => status,
  begin: async () => {
    if (status.mode === 'server') status = { ...status, mode: 'migrating', migrationId: uuidv7() };
    return status;
  },
  page: async (entity) => ({
    items: JSON.parse(JSON.stringify(snapshot[entity])) as unknown[],
    next: null,
  }),
  manifest: async () => ({
    migrationId: status.migrationId!,
    counts: Object.fromEntries(
      Object.entries(snapshot).map(([name, items]) => [name, items.length])
    ),
    digest: await journalHash(
      Object.entries(snapshot)
        .map(
          ([name, items]) =>
            name + '\n' + items.map((item: unknown) => JSON.stringify(item) + '\n').join('')
        )
        .join('')
    ),
  }),
  complete: async (receipt) => {
    status = { ...status, mode: 'private', vaultReceipt: receipt.vaultDigest };
    return status;
  },
} satisfies JournalMigrationApi & { status(): Promise<JournalStorageStatus> };
export const removeHostedJournalOriginals = async () => {
  status = { ...status, hostedPurgedAt: new Date().toISOString() };
  return status;
};
export const publishJournalTask = async (proposalId: string, task: { title: string }) => {
  if (Object.keys(task).some((key) => !['title', 'dueDate', 'projectId'].includes(key)))
    throw Error('Unexpected private publication');
  return { id: proposalId };
};
export const journalApi = {
  days: async () => [
    {
      ...day,
      segmentCount: 1,
      totalDurationMs: 0,
      firstCapturedAt: at,
      lastCapturedAt: at,
      preview: segment.transcript,
    },
  ],
  day: async () => ({ ...day, segments: [{ ...segment, observations: [] }] }),
};
export const proposalsApi = {
  list: async () => [],
  accept: async () => {
    throw Error('No hosted proposal');
  },
  reject: async () => {
    throw Error('No hosted proposal');
  },
};
