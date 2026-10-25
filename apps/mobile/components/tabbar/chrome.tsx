import * as React from 'react';
import { Platform, useWindowDimensions } from 'react-native';

import { TAB_DESTINATIONS } from '@/hooks/useTabSlots';
import { useIsLargeScreen } from '@/lib/responsive';
import { BAR_RESERVED } from './barGeometry';
import { RAIL_RESERVED, railStackHeight } from './railGeometry';
import { TAB_BAR_HORIZONTAL_PADDING } from './theme';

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
 * How much room the tab chrome takes, per edge.
 *
 * One question with two answers, because the chrome is not always a bottom bar. On a phone it is
 * `LucidTabBar` floating at the bottom, including on iPad; other wide canvases use a leading rail.
 * Both float over full-bleed scenes, so in either case the surfaces above have to reserve the
 * footprint themselves rather than being shortened by a navigator.
 *
 * This is the ONLY thing outside `components/tabbar/` that should have an opinion about that
 * footprint. Before it, ten files imported `BAR_RESERVED` and each decided for itself whether the
 * safe area was part of the number — three different answers to the same question, and every one
 * of them a place the rail would have had to be taught about separately. Ask for the edge you are
 * reserving and ignore the other; a value of zero means the chrome is not on that edge right now.
 *
 * Both values are the chrome's own footprint ABOVE the safe area. Anything that also needs the
 * safe-area half adds `safeAreaExtra`, or reads real insets itself when it sits outside the shell
 * (the Toast does).
 */
export type ChromeInsets = {
  /** The bottom bar's height above the home indicator. Zero once the chrome is a rail. */
  bottom: number;
  /** The rail's width plus its margin, on the leading edge. Zero while the chrome is a bar. */
  left: number;
  /**
   * The safe-area half a surface inside the shell must add for itself, because the shell zeroed
   * the scene's inset on purpose (see above). Zero on iOS, where a SwiftUI `Host` reads UIKit's
   * safe area directly; the real inset on Android, whose `Host` shim is a plain `View`.
   */
  safeAreaExtra: number;
};

export function useChromeInsets(): ChromeInsets {
  const realBottom = React.useContext(RealBottomInset);
  const mode = useChromeMode();
  return React.useMemo(
    () => ({
      bottom: mode === 'rail' ? 0 : BAR_RESERVED,
      left: mode === 'rail' ? RAIL_RESERVED : 0,
      safeAreaExtra: Platform.OS === 'android' ? realBottom : 0,
    }),
    [mode, realBottom]
  );
}

/**
 * Generous allowance for the status bar and whatever sits above the rail's own margin.
 *
 * Deliberately a constant rather than a real safe-area read. `useChromeInsets` is called from the
 * Toast, which mounts OUTSIDE the tab shell, and from surfaces inside it whose insets the shell
 * has zeroed on purpose — so an inset-derived answer would let the two disagree about which chrome
 * is on screen, and the Toast would reserve for a bar while the rail was drawn. Everything here
 * reads window dimensions only, which are the same number everywhere.
 */
const RAIL_HEADROOM = 60;

/**
 * Which chrome this window gets.
 *
 * iPad always uses the bottom edge. Regular-width windows show every destination directly;
 * narrow Split View windows use the compact bar. The rail rules below apply to other platforms.
 *
 * Width decides whether a rail is wanted, and it is width rather than `Platform.isPad` for the
 * reason `useIsLargeScreen` gives: an iPad in a narrow Split View tile is running at a compact
 * size class and wants the phone layout, and a width test captures that while a platform test does
 * not. That is also what makes Android tablets and foldables work here with no branch of their own.
 *
 * Height decides whether one FITS, which is a question the bar never had to ask: the bar's
 * footprint is fixed and its surplus destinations hide behind a chevron, while the rail is as tall
 * as the whole catalog. A window can be wide enough for a rail and too short to hold it — Stage
 * Manager resizes to arbitrary shapes — and a rail running off the bottom edge is worse than the
 * bar it replaced.
 *
 * Measured against the whole catalog rather than the live slot count, which would mean subscribing
 * every screen that reserves space to `useTabSlots` and its organization query. The cost of the
 * conservative answer is that someone not in an org could be given a bar in a window that would
 * have fitted their nine destinations; the cost of the exact one is a query subscription on every
 * surface in the app.
 */
export function useChromeMode(): 'bar' | 'expanded-bar' | 'rail' {
  const { height } = useWindowDimensions();
  const wideEnough = useIsLargeScreen();
  // iPad keeps navigation at the bottom, with every destination visible when the window fits.
  if (Platform.OS === 'ios' && Platform.isPad) return wideEnough ? 'expanded-bar' : 'bar';
  const tallEnough =
    height >=
    railStackHeight(TAB_DESTINATIONS.length) + 2 * TAB_BAR_HORIZONTAL_PADDING + RAIL_HEADROOM;
  return wideEnough && tallEnough ? 'rail' : 'bar';
}

/**
 * Total clearance from the bottom edge of the screen, for a surface inside the tab shell.
 *
 * The sum a scene-level surface wants: the bar's own footprint plus whatever safe area the shell
 * zeroed out from under it. Kept as its own function because the Android twins ask exactly this
 * and nothing else, and spelling `chrome.bottom + chrome.safeAreaExtra` at each of them invites
 * one of them to be written the other way round.
 */
export function useBarReserve(): number {
  const { bottom, safeAreaExtra } = useChromeInsets();
  return bottom + safeAreaExtra;
}

/** RN surfaces own their safe area, including on iOS where native Hosts normally supply it. */
export function useRNBarReserve(): number {
  const { bottom } = useChromeInsets();
  const realBottom = React.useContext(RealBottomInset);
  return bottom > 0 ? bottom + realBottom : 0;
}
