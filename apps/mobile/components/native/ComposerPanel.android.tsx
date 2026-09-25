import type { PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';

/** Android's elevated toast surface, sized by the same stack as the composer. */
export function ComposerPanel({ children, testID }: PropsWithChildren<{ testID: string }>) {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  return (
    <View testID={testID} style={[styles.panel, { backgroundColor: SURFACES[scheme].cardRaised }]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    alignSelf: 'stretch',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 22,
    elevation: 6,
  },
});
