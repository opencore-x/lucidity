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
  const name = typeof target === 'string' ? target.slice(1) : target.pathname.slice(1);
  if (['goal', 'card-info', 'deck', 'card-studio'].includes(name)) {
    navigationRef.dispatch({
      type: 'PUSH',
      payload: { name, params: typeof target === 'string' ? undefined : target.params },
    });
  } else
    Alert.alert(
      'Fixture destination',
      'Source navigation and Lucid chat are outside this preview.'
    );
};
export const useRouter = () => ({
  push: navigate,
  navigate,
  replace: navigate,
  back: () => navigationRef.goBack(),
});
