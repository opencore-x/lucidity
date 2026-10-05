import * as FileSystem from 'expo-file-system/legacy';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { taskDatabaseLeases } from './task-lease';

export const taskAccountPrefix = async (accountId: string) =>
  `lucidity-tasks-${await digestStringAsync(CryptoDigestAlgorithm.SHA256, accountId)}-`;
export function taskDatabaseDirectory() {
  if (!FileSystem.documentDirectory)
    throw new Error('Device storage unavailable.');
  return `${FileSystem.documentDirectory}task-databases/`;
}
export function taskDatabaseScope(apiUrl: string, accountId: string) {
  return JSON.stringify([new URL(apiUrl).href.replace(/\/$/, ''), accountId]);
}
export async function clearTaskAccountData(accountId: string) {
  await taskDatabaseLeases.releaseMatching(
    (scope) => JSON.parse(scope)[1] === accountId,
  );
  const directory = taskDatabaseDirectory();
  if (!(await FileSystem.getInfoAsync(directory)).exists) return;
  const prefix = await taskAccountPrefix(accountId);
  for (const name of await FileSystem.readDirectoryAsync(directory)) {
    if (name.startsWith(prefix))
      await FileSystem.deleteAsync(directory + name, { idempotent: true });
  }
}
