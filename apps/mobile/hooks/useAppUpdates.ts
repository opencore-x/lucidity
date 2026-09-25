import * as React from 'react';
import { AppState, Platform, TurboModuleRegistry, type TurboModule } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { describeRunningApp, readSource } from '@/lib/appVersion';

/** Returning to the app checks for an update at most this often. Launch already checks. */
const CHECK_EVERY_MS = 15 * 60_000;

interface SourceCodeSpec extends TurboModule {
  getConstants(): { scriptURL: string | null };
}

/** The Metro a dev build loaded its JavaScript from, as `http://host:port`. Null in a release. */
function devServer(): string | null {
  if (!__DEV__) return null;
  const url = TurboModuleRegistry.get<SourceCodeSpec>('SourceCode')?.getConstants().scriptURL;
  return url?.match(/^https?:\/\/[^/]+/)?.[0] ?? null;
}

/** The store version and build of this binary, plus which OTA update (if any) is running. */
export function useRunningApp(fallbackVersion: string) {
  const { currentlyRunning } = Updates.useUpdates();
  const metro = devServer();
  // Asked each time Settings opens: the checkout may have moved on since the bundle was served.
  const { data: metroSource } = useQuery({
    queryKey: ['metro-source', metro],
    queryFn: async () => readSource(await (await fetch(`${metro}/lucidity/source`)).json()),
    enabled: !!metro,
    staleTime: 0,
    retry: false,
  });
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
    // A dev build's embedded config is from its last native build, not from the JavaScript.
    source: metro ? metroSource : readSource(Constants.expoConfig?.extra?.source),
    metro: metro?.replace(/^https?:\/\//, ''),
  });
}

/**
 * True once an update has downloaded and only needs a restart. Launch downloads in the
 * background (`checkAutomatically: 'ON_LOAD'`), and coming back to the app checks again, so the
 * update is found while the app is open instead of on the launch after next.
 */
export function useUpdateReady(): boolean {
  const { isUpdatePending } = Updates.useUpdates();
  React.useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;
    let lastCheck = Date.now();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || Date.now() - lastCheck < CHECK_EVERY_MS) return;
      lastCheck = Date.now();
      Updates.checkForUpdateAsync()
        .then((result) => (result.isAvailable ? Updates.fetchUpdateAsync() : null))
        .catch(() => {});
    });
    return () => subscription.remove();
  }, []);
  return isUpdatePending;
}

export function restartIntoUpdate() {
  void Updates.reloadAsync().catch(() => {});
}
