import type { ErrorBoundaryProps } from 'expo-router';
import { Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';

/** Works even when the app's providers or fonts failed to mount. Never render the exception. */
export function AppErrorBoundary({ retry }: ErrorBoundaryProps) {
  const dark = useColorScheme() === 'dark';
  return (
    <View style={[styles.root, { backgroundColor: dark ? '#111111' : '#F2F2F7' }]}>
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: dark ? '#FFFFFF' : '#111111' }]}>
        Something went wrong
      </Text>
      <Text style={[styles.detail, { color: dark ? '#AEAEB2' : '#636366' }]}>
        We couldn’t open this screen. Try again, or close and reopen Lucidity.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={retry}
        style={({ pressed }) => [styles.button, { opacity: pressed ? 0.7 : 1 }]}>
        <Text style={styles.buttonLabel}>Try again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, padding: 32, gap: 16, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 24, fontWeight: '600', textAlign: 'center' },
  detail: { fontSize: 16, lineHeight: 24, textAlign: 'center', maxWidth: 360 },
  button: {
    marginTop: 8,
    backgroundColor: '#007AFF',
    borderRadius: 24,
    paddingVertical: 14,
    paddingHorizontal: 32,
  },
  buttonLabel: { color: '#FFFFFF', fontSize: 17, fontWeight: '600' },
});
