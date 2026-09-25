import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { restartIntoUpdate, useUpdateReady } from '@/hooks/useAppUpdates';
import { useToastStore } from '@/stores/toastStore';
import { useToastPlacement } from '@/components/toastPlacement';
import { ANDROID_ACCENT } from '@/lib/androidTheme';

/** Android twin of the update toast: the undo toast's snackbar, with Later and Restart. */
export function UpdateToast() {
  const ready = useUpdateReady();
  const [later, setLater] = React.useState(false);
  const undoShowing = useToastStore((s) => s.visible);
  const { bottom, leading } = useToastPlacement();

  if (!ready || later || undoShowing) return null;

  return (
    <Animated.View
      entering={FadeInDown.duration(250)}
      exiting={FadeOutDown.duration(200)}
      style={[styles.wrap, { bottom, left: 16 + leading }]}
      pointerEvents="box-none">
      <View style={styles.bar}>
        <Text style={styles.message}>Update ready</Text>
        <Pressable
          onPress={() => setLater(true)}
          accessibilityRole="button"
          android_ripple={{ color: '#FFFFFF22' }}
          style={styles.action}>
          <Text style={[styles.actionText, styles.later]}>Later</Text>
        </Pressable>
        <Pressable
          onPress={restartIntoUpdate}
          accessibilityRole="button"
          android_ripple={{ color: '#FFFFFF22' }}
          style={styles.action}>
          <Text style={styles.actionText}>Restart</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#2A2A2E',
    borderRadius: 16,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 12,
    elevation: 6,
  },
  message: { flex: 1, color: '#FFFFFF', fontSize: 14 },
  action: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 },
  actionText: { color: ANDROID_ACCENT.dark, fontSize: 14, fontWeight: '600' },
  later: { color: '#AEAEB2' },
});
