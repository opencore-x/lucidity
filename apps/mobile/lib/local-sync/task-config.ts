import Constants from 'expo-constants';
import { Platform } from 'react-native';

const setting = process.env.EXPO_PUBLIC_TASK_SYNC_ENABLED;

export const taskSyncEnabled = Platform.OS !== 'web' &&
  (setting === undefined ? Constants.expoConfig?.extra?.taskSyncEnabled === true : setting === '1');
