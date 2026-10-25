import * as React from 'react';
import { Alert } from 'react-native';
import {
  createNavigationContainerRef,
  useNavigation,
  useRoute,
} from 'expo-router/react-navigation';
import type { NativeStackNavigationOptions } from 'expo-router/build/react-navigation/native-stack';
export { useFocusEffect } from 'expo-router/react-navigation';
export const navigationRef = createNavigationContainerRef<Record<string, object | undefined>>();
const listeners = new Set<() => void>();
export const navigationChanged = () => listeners.forEach((listener) => listener());
export const usePathname = () =>
  React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => {
      const name = navigationRef.isReady() ? navigationRef.getCurrentRoute()?.name : undefined;
      return name === 'index' ? '/' : `/${name ?? ''}`;
    }
  );
function Screen({ options }: { options: NativeStackNavigationOptions }) {
  const navigation = useNavigation();
  React.useLayoutEffect(() => {
    navigation.setOptions(options);
  }, [navigation, options]);
  return null;
}
export const Stack = { Screen };
export function useLocalSearchParams<T>() {
  return (useRoute().params ?? {}) as T;
}
const navigate = (target: string | { pathname: string; params?: object }) => {
  const path = typeof target === 'string' ? target : target.pathname;
  const name = path.split('/').filter(Boolean).pop() ?? 'index';
  if (['repo-settings', 'archived-worktrees'].includes(name)) {
    const stack = navigationRef
      .getRootState()
      .routes.find((route) => route.name === '(code)')?.state;
    navigationRef.dispatch({
      type: 'PUSH',
      target: stack?.key,
      payload: { name, params: typeof target === 'string' ? undefined : target.params },
    });
  } else Alert.alert('Fixture destination', 'This screen is outside the archive preview.');
};
export const router = {
  push: navigate,
  navigate,
  replace: navigate,
  dismissTo: (target: { pathname: string; params?: object }) => {
    const stack = navigationRef.getRootState().routes.find((route) => route.name === '(code)')?.state;
    navigationRef.dispatch({ type: 'POP_TO', target: stack?.key, payload: { name: 'index', params: target.params } });
  },
  back: () => navigationRef.goBack(),
};
export const useRouter = () => router;
