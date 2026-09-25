import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { describeRunningApp } from '@/lib/appVersion';

/** The store version and build of this binary, plus which OTA update (if any) is running. */
export function useRunningApp(fallbackVersion: string) {
  const { currentlyRunning } = Updates.useUpdates();
  // The binary's own build number. `expoConfig` comes from the running update's manifest, which
  // was evaluated when the OTA was published, so its build number is not this binary's.
  const build =
    Platform.OS === 'ios' ? Constants.platform?.ios?.buildNumber : Constants.platform?.android?.versionCode;
  return describeRunningApp({
    version: Constants.expoConfig?.version ?? fallbackVersion,
    build,
    updateId: currentlyRunning.updateId,
    createdAt: currentlyRunning.createdAt,
    isEmbeddedLaunch: currentlyRunning.isEmbeddedLaunch,
  });
}
