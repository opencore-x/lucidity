import { disableCodingActivity } from '../codingActivity';
import { usePendingCodingActivityStore } from '../../stores/pendingCodingActivityStore';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import * as Notifications from 'expo-notifications';
import { openDatabaseAsync } from 'expo-sqlite';
import { create } from 'zustand';
import { Platform } from 'react-native';
import {
  accountCacheFile,
  blockDeletedAccountWrites,
  scopeBelongsToAccount,
  type DeletedAccount,
  type DeletionMarker,
} from './account-deletion';
import { quickCaptureRegistration } from '../quickCapture';
import { watchCaptureRegistration } from '../quickCapture/watch';
import { removeApiKeyFromKeychain } from '../keychain';
import { localSearchIndex } from '../vault-search/storage';
import { flushSessionWrites } from '../sessionStore';
import { flushContributionWrites } from '../githubContributionStorage';
import { resetAccountUi } from './resetAccountUi';
import { disableReminderDelivery } from '../notifications';
import { useNavPrefsStore } from '../../stores/navPrefsStore';
import { useComputerStore } from '../../stores/computerStore';
import { useAttentionStore } from '../../stores/attentionStore';
import { useOrgDiscoveryStore } from '../../stores/orgDiscoveryStore';
import { usePendingInviteStore } from '../../stores/pendingInviteStore';
import { clearTaskAccountData } from '../local-sync/task-files';

const KEY = 'lucidity-account-deletion';
export const useAccountDeletion = create<{ account: DeletionMarker | null }>(
  () => ({ account: null }),
);
export const saveDeletionMarker = (account: DeletionMarker) =>
  SecureStore.setItemAsync(KEY, JSON.stringify(account));
export const forgetDeletionMarker = () => SecureStore.deleteItemAsync(KEY);
export async function loadDeletionMarker(): Promise<DeletionMarker | null> {
  const value = await SecureStore.getItemAsync(KEY);
  if (!value) return null;
  const account = JSON.parse(value);
  if (
    typeof account.clerkId !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(account.userId)
  )
    throw new Error('Invalid deletion marker');
  return account;
}

export function beginLocalAccountDeletion(account: DeletionMarker) {
  // Unmount account providers first, stopping sockets, outboxes and delayed saves.
  useAccountDeletion.setState({ account });
}

export async function clearDeletedAccountData(account: DeletedAccount) {
  blockDeletedAccountWrites(account);
  quickCaptureRegistration?.disable();
  watchCaptureRegistration?.disable();
  await disableCodingActivity();
  usePendingCodingActivityStore.getState().setTarget(null);
  await disableReminderDelivery();
  await Notifications.dismissAllNotificationsAsync();
  const removed = await removeApiKeyFromKeychain();
  if (Platform.OS === 'ios' && !removed)
    throw new Error('Could not clear the saved API key');
  await Promise.all([flushSessionWrites(), flushContributionWrites()]);
  await clearTaskAccountData(account.clerkId);
  const root = FileSystem.documentDirectory;
  if (!root) throw new Error('Local storage unavailable');
  for (const name of await FileSystem.readDirectoryAsync(root)) {
    if (accountCacheFile(name, account))
      await FileSystem.deleteAsync(root + name, { idempotent: true });
  }
  await FileSystem.deleteAsync(`${root}journal-recovery/${account.userId}`, {
    idempotent: true,
  });
  for (const [file, table] of [
    ['lucidity-local-sync.db', 'sync_accounts'],
    ['day-plans.db', 'drafts'],
    ['project-requests.db', 'requests'],
  ]) {
    if (!(await FileSystem.getInfoAsync(`${root}SQLite/${file}`)).exists)
      continue;
    const db = await openDatabaseAsync(file!);
    await db.execAsync('PRAGMA secure_delete = ON');
    const exists = await db.getFirstAsync(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      table!,
    );
    if (!exists) continue;
    const rows = await db.getAllAsync<{ scope: string }>(
      `SELECT scope FROM ${table}`,
    );
    for (const row of rows)
      if (scopeBelongsToAccount(row.scope, account))
        await db.runAsync(`DELETE FROM ${table} WHERE scope = ?`, row.scope);
    await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE)');
  }
  await (await localSearchIndex()).clear();
  resetAccountUi();
  useComputerStore.setState({ account: null, presence: null, status: 'idle' });
  useNavPrefsStore.setState({
    ...useNavPrefsStore.getInitialState(),
    hasHydrated: true,
  });
  useAttentionStore.getState().clearAttention();
  useOrgDiscoveryStore.setState(useOrgDiscoveryStore.getInitialState());
  usePendingInviteStore.setState({
    ...usePendingInviteStore.getInitialState(),
    hasHydrated: true,
  });
  for (const key of [
    'lucidity-attention-v2',
    'lucidity-org-discovery',
    'lucidity-pending-invite',
    'lucidity-pending-coding-activity',
  ])
    await SecureStore.deleteItemAsync(key);
}
