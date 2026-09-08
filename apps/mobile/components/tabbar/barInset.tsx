import * as React from 'react';
import { Platform } from 'react-native';

import { BAR_RESERVED } from './barGeometry';

/**
 * The device's REAL bottom inset, published by the tab shell.
 *
 * `(tabs)/_layout.tsx` deliberately hands its scenes a safe-area context with `bottom: 0`, so
 * content lays out all the way to the true bottom and scrolls behind the floating bar rather
 * than stopping at the home indicator. That is the intended design, and it means
 * `useSafeAreaInsets().bottom` inside any tab scene is ZERO.
 *
 * Which quietly breaks every surface that reserves the bar's footprint. The bar's own top edge
 * is at `realInsets.bottom + BAR_RESERVED` from the screen bottom (`LucidTabBar` positions
 * itself with the same expression), so a surface reserving `insets.bottom + BAR_RESERVED` from
 * inside a scene reserves `0 + BAR_RESERVED` and comes up short by exactly the home indicator.
 *
 * iOS never noticed. A SwiftUI `Host` reads UIKit's own safe area, which the RN provider does
 * not touch, so iOS surfaces get that half for free and `BAR_RESERVED` is the whole of what they
 * must add. The Android shim's `Host` is a plain `View` with no safe-area handling at all, so
 * Android gets neither half and the bar sits on the last row.
 *
 * Not `initialWindowMetrics`, which would also read the true inset: switching between gesture
 * and three-button navigation changes the bottom inset without remounting anything, and metrics
 * captured at startup would then be stale. This comes from the live value the shell already holds.
 */
const RealBottomInset = React.createContext(0);

export function RealBottomInsetProvider({
  value,
  children,
}: {
  value: number;
  children: React.ReactNode;
}) {
  return <RealBottomInset value={value}>{children}</RealBottomInset>;
}

/**
 * How much space a surface inside the tab shell must reserve to clear the floating bar.
 *
 * iOS adds only `BAR_RESERVED`, because UIKit supplies the safe area underneath it. Android has
 * to add both halves itself.
 */
export function useBarReserve(): number {
  const realBottom = React.useContext(RealBottomInset);
  return Platform.OS === 'android' ? BAR_RESERVED + realBottom : BAR_RESERVED;
}
