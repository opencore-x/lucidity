import * as React from 'react';
import { Keyboard, useWindowDimensions } from 'react-native';

/** Whether the software keyboard covers the floating bottom navigation. */
export function useDockedKeyboard(bottomInset: number): boolean {
  // SwiftUI owns keyboard avoidance. These events remove the extra navigation clearance
  // while the keyboard covers the bar; will-events keep that change in step with its animation.
  const { height: windowHeight } = useWindowDimensions();
  const [keyboardUp, setKeyboardUp] = React.useState(false);
  React.useEffect(() => {
    if (!bottomInset) return;
    // Sheet dismissal can emit willShow with a full keyboard height positioned
    // below the screen (hardware keyboard). Only an occluding frame covers the
    // dock; otherwise dropping its clearance puts Send under the global button.
    const update = (frame: { screenY: number; height: number }) =>
      setKeyboardUp(
        frame.height > 0 &&
          frame.screenY < windowHeight - bottomInset &&
          frame.screenY + frame.height >= windowHeight - 1,
      );
    const metrics = Keyboard.metrics();
    if (metrics) update(metrics);
    else setKeyboardUp(false);
    const show = Keyboard.addListener('keyboardWillShow', (event) =>
      update(event.endCoordinates),
    );
    const change = Keyboard.addListener('keyboardWillChangeFrame', (event) =>
      update(event.endCoordinates),
    );
    const hide = Keyboard.addListener('keyboardWillHide', () =>
      setKeyboardUp(false),
    );
    // A worktree switch can mount this hook after willHide but before didHide. RN's metrics
    // still hold the shown frame then, so completion events must settle the new surface too.
    const shown = Keyboard.addListener('keyboardDidShow', (event) =>
      update(event.endCoordinates),
    );
    const changed = Keyboard.addListener('keyboardDidChangeFrame', (event) =>
      update(event.endCoordinates),
    );
    const hidden = Keyboard.addListener('keyboardDidHide', () =>
      setKeyboardUp(false),
    );
    return () => {
      show.remove();
      change.remove();
      hide.remove();
      shown.remove();
      changed.remove();
      hidden.remove();
    };
  }, [bottomInset, windowHeight]);
  return bottomInset > 0 && keyboardUp;
}
