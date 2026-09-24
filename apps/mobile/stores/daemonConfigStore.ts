import * as FileSystem from 'expo-file-system/legacy';
import { create } from 'zustand';
import { Alert } from 'react-native';
import { getSharedRoomClient } from '@/lib/roomClient';
import { daemonConfigState } from '@/lib/daemon-config-state';

export { roleModel, roleEffort, type ModelRole } from '@/lib/daemon-config-state';

const configPath = (account: string) =>
  `${FileSystem.documentDirectory}computer-config-${encodeURIComponent(account)}.json`;

/** Confirmed, account-scoped settings shared by the composer and computer settings. */
export const useDaemonConfigStore = create(
  daemonConfigState({
    client: getSharedRoomClient,
    load: (account) => FileSystem.readAsStringAsync(configPath(account)),
    save: (account, value) => FileSystem.writeAsStringAsync(configPath(account), value),
    notify: (message) => Alert.alert("Couldn't update model settings", message),
  })
);
