import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';
import { useHandlePromptStore } from '@/stores/handlePromptStore';

/** What a screen that needs a handle shows until there is one. The button opens the sheet. */
export function HandleNeeded({ message }: { message: string }) {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const open = useHandlePromptStore((s) => s.open);
  return (
    <View style={[styles.root, { backgroundColor: COLORS[scheme].background }]}>
      <Text style={[styles.title, { color: COLORS[scheme].foreground }]}>A conversation away</Text>
      <Text style={styles.message}>{message}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={open}
        style={({ pressed }) => [styles.button, { opacity: pressed ? 0.7 : 1 }]}>
        <Text style={styles.buttonLabel}>Choose your @handle</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  title: { fontSize: 20, fontFamily: FONTS.semibold, marginBottom: 8 },
  message: { fontSize: 15, fontFamily: FONTS.regular, color: '#8E8E93', textAlign: 'center', marginBottom: 24 },
  button: { backgroundColor: '#0A84FF', borderRadius: 24, paddingHorizontal: 28, paddingVertical: 13 },
  buttonLabel: { color: '#FFFFFF', fontSize: 16, fontFamily: FONTS.semibold },
});
