import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useToastStore } from '@/stores/toastStore';
import { useToastPlacement } from '@/components/toastPlacement';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT } from '@/lib/androidTheme';

/**
 * Android twin of the undo toast, and worth building properly rather than stubbing: it is the
 * only way back from a swipe-to-delete. A null twin would make deletion silently permanent on
 * Android, which is a data-loss bug wearing a missing-component costume.
 *
 * Material's snackbar rather than the iOS glass capsule. There is no glass on Android and no
 * way to fake it, so this is a rounded elevated surface, which is the same idea in the local
 * language: something transient floating above the content.
 *
 * The bottom offset arithmetic is copied from the iOS file including its reasoning. The toast
 * mounts at the root layout, outside the inflated safe-area provider in `(tabs)/_layout.tsx`,
 * so it sees the real inset and has to add the floating bar's height itself. Pushed detail
 * screens have no bar, so they sit just above the gesture area.
 */
export function Toast() {
  const { visible, message, actionLabel, handleUndo, onSettings, handleSettings } = useToastStore();
  const { bottom: bottomOffset, leading: leadingOffset } = useToastPlacement();

  if (!visible) return null;

  // A pushed detail screen covers the tab shell entirely, rail and all, so on one of those the
  // toast owes the chrome nothing on either axis.
  return (
    <Animated.View
      entering={FadeInDown.duration(250)}
      exiting={FadeOutDown.duration(200)}
      style={[styles.wrap, { bottom: bottomOffset, left: 16 + leadingOffset }]}
      pointerEvents="box-none">
      <View style={styles.bar}>
        <Text style={styles.message} numberOfLines={onSettings || actionLabel !== 'Undo' ? 1 : undefined}>
          {message}
        </Text>
        <Pressable
          onPress={handleUndo}
          accessibilityLabel={actionLabel}
          accessibilityRole="button"
          android_ripple={{ color: '#FFFFFF22' }}
          style={onSettings ? styles.icon : styles.undo}
          // Material's own minimum, and the snackbar action is the one control here that a
          // person reaches for in a hurry.
          hitSlop={onSettings ? undefined : 12}>
          {onSettings ? (
            <SfIcon name="arrow.uturn.backward" size={20} color={ANDROID_ACCENT.dark} />
          ) : (
            <Text style={styles.undoText}>{actionLabel}</Text>
          )}
        </Pressable>
        {onSettings ? (
          <Pressable
            onPress={handleSettings}
            accessibilityRole="button"
            accessibilityLabel="Repo settings"
            android_ripple={{ color: '#FFFFFF22' }}
            style={styles.icon}>
            <SfIcon name="gearshape" size={20} color={ANDROID_ACCENT.dark} />
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#2A2A2E',
    borderRadius: 16,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 12,
    elevation: 6,
  },
  message: { flex: 1, color: '#FFFFFF', fontSize: 14 },
  icon: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  undo: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 },
  undoText: { color: ANDROID_ACCENT.dark, fontSize: 14, fontWeight: '600' },
});
