import * as React from 'react';
import { Spacer } from '@expo/ui/swift-ui';
import { initialWindowMetrics } from 'react-native-safe-area-context';
import { frame, listRowInsets, listRowBackground, listRowSeparator } from '@/lib/ui/modifiers';
import { useChromeInsets } from '@/components/tabbar/chrome';

// SwiftUI reads a fully-transparent color as `Color.clear`, so the reserved row draws nothing —
// no grouped-cell card, just empty space the list content can rest above.
const CLEAR = '#00000000';

/**
 * An invisible final row that reserves the floating tab bar's footprint at the bottom of a
 * SwiftUI `List`. The list itself runs full-height and scrolls its rows *behind* the translucent
 * glass (that bleed is the whole point — see `(tabs)/_layout.tsx`); this row just keeps the last
 * real row reachable, resting clear of the bar rather than tucked under it.
 *
 * Sized to the full bar clearance — the home-indicator inset plus the bar's own height above it.
 * A full-height `Host` already insets its `List` by the home indicator, so this errs a touch long
 * (a little air under the last row), which is the safe direction: the one thing we can't have is
 * the last row hiding under the bar. Drop it in as the last child of the `List`.
 */
export function ListBottomInset() {
  const height = (initialWindowMetrics?.insets.bottom ?? 0) + useChromeInsets().bottom;
  return (
    <Spacer
      modifiers={[
        frame({ height }),
        listRowInsets({ top: 0, bottom: 0, leading: 0, trailing: 0 }),
        listRowBackground(CLEAR),
        listRowSeparator('hidden'),
      ]}
    />
  );
}
