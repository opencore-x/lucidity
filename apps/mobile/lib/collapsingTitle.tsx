import * as React from 'react';
import { Platform } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { useScrollGeometryChange } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from './theme';
import { NATIVE_FONTS } from './fonts';

/**
 * The small inline nav-bar title, for screens whose content is an `@expo/ui` SwiftUI `List`.
 *
 * The *large* title is native and needs nothing from this file — `headerLargeTitle` collapses
 * correctly over a SwiftUI `List` as long as the `Host` is the screen's ROOT view. #190 was
 * long diagnosed as a UIKit limitation (expo/expo#40717) and worked around by rebuilding the
 * heading as a list row; the real cause was an RN `<View style={{flex:1}}>` wrapping the
 * `Host`, which hides the SwiftUI `UIScrollView` from react-native-screens' search.
 * `app/settings.tsx` never had the bug because it never had the wrapper.
 *
 * What iOS does NOT draw for us in that arrangement is the small inline title that fades in
 * as the large one leaves — so that half stays here. `useScrollGeometryChange` (SDK 57)
 * reports the SwiftUI scroll view's offset directly, and drives the opacity on the UI thread
 * via a worklet, so there is no JS round-trip per frame.
 *
 * The rebuilt-heading approach (`LargeTitleRow`) was removed on 2026-07-31: a heading as a
 * real list row sits below the List's top inset AND above a full section gap, measuring 142pt
 * from nav bar to first content against the native 64pt.
 *
 * @platform ios 18+ — below that `useScrollGeometryChange` is a no-op, so the inline title
 * stays hidden. The native large title and its collapse are unaffected.
 */
export function useCollapsingTitle(title: string) {
  const progress = useSharedValue(0);

  // Fade the inline title in over the span where the heading row is leaving the viewport.
  const scrollModifier = useScrollGeometryChange((geometry) => {
    'worklet';
    const p = (geometry.contentOffsetY - FADE_START) / FADE_DISTANCE;
    progress.value = p < 0 ? 0 : p > 1 ? 1 : p;
  });

  const collapsed = React.useCallback(
    () => <CollapsedTitle title={title} progress={progress} />,
    [title, progress]
  );

  /**
   * Android gets no custom title at all, and that is the whole fix rather than a fallback.
   *
   * This one is a CROSS-FADE partner: it starts at opacity 0 and is faded in by
   * `useScrollGeometryChange`, which reports a SwiftUI scroll view's offset and does nothing on
   * Android. So `progress` stays 0 forever there and the title is invisible — on the Journal
   * screen the app bar was a back arrow and nothing else, which reads as a screen that forgot to
   * set a title rather than as one whose title is transparent. It hides best on a short screen,
   * because there is nothing to scroll that would have revealed it.
   *
   * There is nothing to replace it with either: Android has no large title to cross-fade out of,
   * so `title` on its own is exactly right, and react-native-screens draws it in the Material top
   * app bar. Eleven screens go through here.
   */
  const headerTitle = Platform.OS === 'android' ? undefined : collapsed;

  return { scrollModifier, headerTitle, progress };
}

/** Where the cross-fade starts and how long it takes, in points of scroll offset. Tuned so the
 *  inline title is fully in about when the heading's baseline reaches the nav bar. */
const FADE_START = 8;
const FADE_DISTANCE = 32;

function CollapsedTitle({ title, progress }: { title: string; progress: { value: number } }) {
  const { colorScheme: scheme } = useColorScheme();
  const style = useAnimatedStyle(() => ({ opacity: progress.value }));
  return (
    <Animated.Text
      numberOfLines={1}
      style={[
        style,
        { fontFamily: NATIVE_FONTS.bold, fontSize: 19, color: COLORS[scheme].foreground },
      ]}>
      {title}
    </Animated.Text>
  );
}
