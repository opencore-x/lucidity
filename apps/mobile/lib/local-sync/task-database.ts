import { PowerSyncDatabase } from '@powersync/react-native';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { taskSyncSchema } from './task-schema';

/** The account provider owns one open handle and closes it before re-opening this scope. */
export async function openTaskDatabase(apiUrl: string, accountId: string) {
  if (!accountId) throw new Error('Sign in before opening saved tasks.');
  const endpoint = new URL(apiUrl);
  const scope = JSON.stringify([endpoint.href.replace(/\/$/, ''), accountId]);
  const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, scope);
  const database = new PowerSyncDatabase({
    schema: taskSyncSchema,
    database: { dbFilename: `lucidity-tasks-${hash}.sqlite` },
  });
  try {
    await database.init();
    await database.execute('PRAGMA synchronous = FULL');
    return database;
  } catch (error) {
    await database.close().catch(() => {});
    throw error;
  }
}
