import * as React from 'react';
import type { useNativeState } from '@expo/ui/swift-ui';
import { scheduleOnRN } from 'react-native-worklets';

/** SwiftUI field events can coalesce rapid edits. Observe the bound value so
 * React receives the complete text, including edits made by a hardware keyboard. */
export function useNativeTextChange(
  state: ReturnType<typeof useNativeState<string>>,
  onChange: (text: string) => void
) {
  const callback = React.useRef(onChange);
  React.useLayoutEffect(() => {
    callback.current = onChange;
  }, [onChange]);
  const notify = React.useCallback((text: string) => callback.current(text), []);
  React.useEffect(() => {
    state.onChange = (text) => {
      'worklet';
      scheduleOnRN(notify, text);
    };
    return () => {
      state.onChange = null;
    };
  }, [state, notify]);
}
