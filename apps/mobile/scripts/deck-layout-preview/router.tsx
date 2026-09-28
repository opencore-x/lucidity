import * as React from 'react';
import { createNavigationContainerRef, useNavigation } from 'expo-router/react-navigation';
import type { NativeStackNavigationOptions } from 'expo-router/build/react-navigation/native-stack';

export const navigationRef = createNavigationContainerRef<{
  index: undefined;
  controls: undefined;
}>();
export const openControls = () => navigationRef.navigate('controls');
export const useRouter = () => ({
  push: openControls,
  navigate: openControls,
  back: () => navigationRef.goBack(),
});
function Screen({ options }: { options: NativeStackNavigationOptions }) {
  const navigation = useNavigation();
  React.useLayoutEffect(() => {
    navigation.setOptions(options);
  }, [navigation, options]);
  return null;
}
export const Stack = { Screen };
