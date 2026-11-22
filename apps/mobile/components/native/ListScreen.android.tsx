import * as React from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import { useAutomationColors } from '@/components/automations/controls';

/** iOS spaces its first section from the large title. Android has no large title to clear. */
export const underTitle = () => undefined;

/** The frame every panel screen shares on Android: the Material app bar's title and one scroll column. */
export function ListScreen({ title, children, headerRight }: { title: string; children: React.ReactNode; headerRight?: () => React.ReactNode }) {
  const colors = useAutomationColors();
  const insets = useSafeAreaInsets();
  return (
    <>
      <Stack.Screen options={{ title, contentStyle: { backgroundColor: colors.bg }, ...(headerRight ? { headerRight } : {}) }} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{
          padding: 20,
          gap: 18,
          paddingBottom: insets.bottom + 36,
          width: '100%',
          maxWidth: 700,
          alignSelf: 'center',
        }}
      >
        {children}
      </ScrollView>
    </>
  );
}
