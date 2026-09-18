import * as React from 'react';
import { useNavigation, useRoute } from 'expo-router/react-navigation';
export const Stack = {
  Screen: ({ options }: { options: object }) => {
    const navigation = useNavigation();
    React.useLayoutEffect(() => {
      navigation.setOptions(options);
    }, [navigation, options]);
    return null;
  },
};
export function useRouter() {
  const navigation = useNavigation<any>();
  return React.useMemo(
    () => ({
      back: () => navigation.goBack(),
      push: (target: string | { pathname: string; params: Record<string, string> }) => {
        if (typeof target !== 'string') navigation.navigate('fix', target.params);
        else if (target === '/review') navigation.navigate('review');
        else navigation.navigate('day', { date: target.split('/').at(-1) });
      },
    }),
    [navigation]
  );
}
export const useLocalSearchParams = <T,>() => useRoute().params as T;
