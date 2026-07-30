import * as React from 'react';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { Text as UIText } from '@expo/ui/swift-ui';

import {
  useScrollGeometryChange,
  font,
  foregroundStyle,
  padding,
  listRowSeparator,
  listRowInsets,
  listRowBackground,
  frame,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from './theme';
import { NATIVE_FONTS } from './fonts';

/**
 * The iOS large title, rebuilt for screens whose content is an `@expo/ui` SwiftUI `List`.
 *
 * `headerLargeTitle` is driven by react-native-screens watching an RN scroll view's content
 * offset. A SwiftUI `List` scrolls inside its own `UIScrollView`, buried in the Host's hosting
 * controller, so react-native-screens never sees it: the title just sits there while the content
 * slides underneath (#190). Upstream tracked this at expo/expo#40717 and closed it as a UIKit
 * issue, so there is nothing to wait for.
 *
 * SDK 57's `useScrollGeometryChange` is the missing half — it reports the SwiftUI scroll view's
 * geometry directly. So the heading becomes a real row at the top of the list (it scrolls away
 * because it IS content, not because we move it) and this drives the inline nav-bar title's
 * opacity to cross-fade in as the heading leaves. Same two-part shape as the system's.
 *
 * ── UPDATE (journal, 2026-07-31): the diagnosis above is only half right. ────────────────
 * react-native-screens fails to find the SwiftUI scroll view when an RN `<View>` is
 * interposed between the screen and the `Host`. Render the `Host` as the screen's ROOT view
 * and the NATIVE `headerLargeTitle` collapses correctly over an @expo/ui `List` — which is
 * why `app/settings.tsx` (Host at the root, no wrapper) never needed this at all.
 *
 * That matters because `LargeTitleRow` is expensive: a real list row sits below the List's
 * top inset and above a full section gap, so the nav-bar-to-content distance is 142pt
 * against the native 64pt. Measured on an iPhone 17 Pro.
 *
 * `app/journal/*` now uses the native large title and imports ONLY `useCollapsingTitle`, for
 * the one piece iOS still doesn't draw in that arrangement: the small inline title. The six
 * screens still importing `LargeTitleRow` should migrate the same way — drop their wrapper
 * `<View>`, drop the row, keep the hook.
 *
 * The callback is a worklet, so the fade runs on the UI thread and stays smooth without a
 * JS-thread round-trip per frame.
 *
 * @platform ios 18+ — below that `useScrollGeometryChange` is a no-op, so the inline title simply
 * stays hidden and the heading scrolls away on its own. Degrades to today's behaviour, minus the
 * large title that never collapsed anyway.
 */
export function useCollapsingTitle(title: string) {
  const progress = useSharedValue(0);

  // Fade the inline title in over the span where the heading row is leaving the viewport.
  const scrollModifier = useScrollGeometryChange((geometry) => {
    'worklet';
    const p = (geometry.contentOffsetY - FADE_START) / FADE_DISTANCE;
    progress.value = p < 0 ? 0 : p > 1 ? 1 : p;
  });

  const headerTitle = React.useCallback(
    () => <CollapsedTitle title={title} progress={progress} />,
    [title, progress]
  );

  return { scrollModifier, headerTitle };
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

/**
 * The big heading, as the first row of the List. It scrolls away because it is content — no
 * transform, no measuring, nothing to keep in sync with the scroll position.
 *
 * Rendered with the list-row chrome stripped (no separator, no insets, no cell background) so it
 * reads as a page heading rather than a list item.
 */
export function LargeTitleRow({ title }: { title: string }) {
  const { colorScheme: scheme } = useColorScheme();
  return (
    <UIText
      modifiers={[
        font({ family: NATIVE_FONTS.bold, size: 38 }),
        foregroundStyle(COLORS[scheme].foreground),
        frame({ maxWidth: Infinity, alignment: 'leading' }),
        padding({ top: 4, bottom: 8 }),
        listRowInsets({ top: 0, leading: 0, bottom: 0, trailing: 0 }),
        listRowSeparator('hidden'),
        // Clear, so the heading reads as sitting on the page background above the first
        // insetGrouped card — where the system large title sits — instead of inside it.
        listRowBackground('transparent'),
      ]}>
      {title}
    </UIText>
  );
}
