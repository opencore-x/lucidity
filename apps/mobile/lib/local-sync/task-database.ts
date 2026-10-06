import { PowerSyncDatabase } from '@powersync/react-native';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { taskSyncSchema } from './task-schema';
import * as FileSystem from 'expo-file-system/legacy';
import {
  taskAccountPrefix,
  taskDatabaseDirectory,
  taskDatabaseScope,
} from './task-files';

/** The account provider owns one open handle and closes it before re-opening this scope. */
export async function openTaskDatabase(apiUrl: string, accountId: string) {
  if (!accountId) throw new Error('Sign in before opening saved tasks.');
  const scope = taskDatabaseScope(apiUrl, accountId);
  const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, scope);
  const directory = taskDatabaseDirectory();
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const database = new PowerSyncDatabase({
    schema: taskSyncSchema,
    database: {
      dbFilename: `${await taskAccountPrefix(accountId)}${hash}.sqlite`,
      dbLocation: decodeURI(directory.replace(/^file:\/\//, '')),
    },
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
