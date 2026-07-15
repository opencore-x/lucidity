import * as React from 'react';
import { Keyboard, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

// Invisible hit-area over the composer's native mic (bottom-right of the card). Estimated from the
// composer geometry — a generous band so it stays over the mic even if the exact spot drifts a
// little between devices. Tune here if a real device shows the target is off.
const HIT_W = 160;
const HIT_H = 64;

function useKeyboardShown(): boolean {
  const [shown, setShown] = React.useState(false);
  React.useEffect(() => {
    const s = Keyboard.addListener('keyboardWillShow', () => setShown(true));
    const h = Keyboard.addListener('keyboardWillHide', () => setShown(false));
    return () => {
      s.remove();
      h.remove();
    };
  }, []);
  return shown;
}

/**
 * Press-and-hold-to-talk over the composer's mic (#290/#135).
 *
 * `@expo/ui@56`'s SwiftUI `Button` can't report press-in/press-out (only a completed tap), so the
 * hold gesture lives in this thin RN layer sitting invisibly over the native mic icon. A gesture-
 * handler long-press with `minDuration(0)` fires on touch-down and — crucially — only ends on the
 * physical lift: `maxDistance` is huge and `shouldCancelWhenOutside(false)`, so finger drift or a
 * long pause never releases it. That makes the stop purely mechanical: leave the button → stop.
 *
 * Hidden while the keyboard is up: the composer lifts with the keyboard and this fixed overlay would
 * no longer sit over the mic. In that state the SwiftUI mic's own tap just dismisses the keyboard,
 * which brings this back.
 */
export function HoldMicOverlay({
  enabled,
  onPressIn,
  onPressOut,
}: {
  /** Voice mode on, composer empty, not mid-reply — i.e. the mic is the composer's trailing control. */
  enabled: boolean;
  onPressIn: () => void;
  onPressOut: () => void;
}) {
  const keyboardShown = useKeyboardShown();
  const gesture = React.useMemo(
    () =>
      Gesture.LongPress()
        .minDuration(0) // begin the moment the finger lands — no hold-to-activate delay
        .maxDistance(100000) // movement never fails the gesture…
        .shouldCancelWhenOutside(false) // …nor does leaving the view bounds
        .runOnJS(true)
        .onStart(() => onPressIn())
        .onFinalize(() => onPressOut()), // fires only on the physical release (or cancel)
    [onPressIn, onPressOut]
  );

  if (!enabled || keyboardShown) return null;
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessibilityRole="button"
        accessibilityLabel="Hold to talk"
        accessibilityHint="Press and hold the mic to record, release to send"
        style={{ position: 'absolute', right: 0, bottom: 0, width: HIT_W, height: HIT_H }}
      />
    </GestureDetector>
  );
}
