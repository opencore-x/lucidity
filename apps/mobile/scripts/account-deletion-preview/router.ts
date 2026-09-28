import * as React from 'react';
import {
  createNavigationContainerRef,
  useNavigation,
} from 'expo-router/react-navigation';
import type { NativeStackNavigationOptions } from 'expo-router/build/react-navigation/native-stack';
export const navigationRef =
  createNavigationContainerRef<Record<string, undefined>>();
function Screen({ options }: { options: NativeStackNavigationOptions }) {
  const navigation = useNavigation();
  React.useLayoutEffect(
    () => navigation.setOptions(options),
    [navigation, options],
  );
  return null;
}
export const Stack = { Screen };
export const useRouter = () => ({ back: () => navigationRef.goBack() });
