import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { Mic, X } from 'lucide-react-native';
import { COLORS } from '@/lib/theme';

const ACCENT = '#0A84FF';
const REC_RED = '#FF3B30';

/**
 * Press-and-hold-to-talk control for the Lucid composer (#290/#135).
 *
 * An RN control — not `@expo/ui` — because a true hold gesture needs separate press-in / press-out
 * events, and `@expo/ui@56`'s SwiftUI surface exposes neither (its `Button` fires on tap-release
 * only, `onLongPressGesture` fires once with no `pressing` flag). `Pressable.onPressIn` starts the
 * capture and `Pressable.onPressOut` — which also fires when the finger slides off the button —
 * stops and commits it. Mounted as an absolute sibling of the SwiftUI chat surface's `Host` (it
 * can't live inside it), shown only in voice mode with the keyboard dismissed, so its fixed bottom
 * position is stable.
 */
export function HoldToTalkBar({
  visible,
  recording,
  onPressIn,
  onPressOut,
  onClose,
  scheme,
  bottomInset,
}: {
  visible: boolean;
  /** Capture is live (engine started) — drives the "listening" cue. */
  recording: boolean;
  /** Finger down on the pill → begin capturing. */
  onPressIn: () => void;
  /** Finger up / left the pill → stop capturing and commit. */
  onPressOut: () => void;
  /** Exit voice mode (back to typing). */
  onClose: () => void;
  scheme: 'light' | 'dark';
  /** Safe-area bottom inset so the tray clears the home indicator. */
  bottomInset: number;
}) {
  // `pressed` covers the brief window between finger-down and the engine actually reporting
  // `recording`, so the pill reacts instantly to the touch.
  const [pressed, setPressed] = React.useState(false);
  if (!visible) return null;
  const active = pressed || recording;
  const c = COLORS[scheme];

  return (
    <Animated.View
      entering={FadeInDown.duration(200)}
      exiting={FadeOutDown.duration(160)}
      pointerEvents="box-none"
      style={styles.wrap}>
      <BlurView
        intensity={40}
        tint={scheme === 'dark' ? 'dark' : 'light'}
        style={[
          styles.tray,
          { paddingBottom: Math.max(bottomInset, 12) + 8, borderTopColor: c.border },
        ]}>
        <View style={styles.row}>
          <Pressable
            onPressIn={() => {
              setPressed(true);
              onPressIn();
            }}
            onPressOut={() => {
              setPressed(false);
              onPressOut();
            }}
            accessibilityRole="button"
            accessibilityLabel="Hold to talk"
            accessibilityHint="Press and hold to record, release to send"
            style={[styles.pill, { backgroundColor: active ? REC_RED : ACCENT }]}>
            <Mic color="#FFFFFF" size={20} />
            <Text style={styles.pillLabel}>
              {active ? 'Listening… release to send' : 'Hold to talk'}
            </Text>
          </Pressable>
          <Pressable
            onPress={onClose}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Exit voice mode"
            style={[styles.close, { backgroundColor: c.card, borderColor: c.border }]}>
            <X color={c.foreground} size={18} />
          </Pressable>
        </View>
      </BlurView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  tray: {
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  pill: {
    flex: 1,
    height: 54,
    borderRadius: 27,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pillLabel: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  close: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
