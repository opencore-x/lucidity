import * as React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useCardColors } from './useCardColors';
import type { DeckPage } from './types';

export { DECK_ASPECT, preferredDeckHeight } from './deckLayout';

/**
 * Android twin of the Deck, the horizontally paged card surface on the Dashboard.
 *
 * The iOS one is a SwiftUI `TabView` in page style, so the swipe physics, the rubber-banding
 * and the page dots are Apple's. There is no equivalent on Android: `TabView` is not in the
 * Compose half at all. A paging `ScrollView` plus hand-drawn dots is the honest substitute,
 * and it gives the same three things the SwiftUI one does, a full-width swipe, snapping, and
 * an affordance saying the surface pages.
 *
 * Two details carried over deliberately from the iOS file, because both were fixed there
 * for reasons that apply equally here:
 *
 * The horizontal inset lives on the PAGE, not on an outer container. That is what lets a
 * swipe carry a card to the screen edge with its neighbour peeking past the gap, instead of
 * the swipe clipping inside an inset box (#329).
 *
 * The dots always show, even for one page. They are the only thing telling you the surface
 * pages at all, and the page count varies run to run, so it cannot be conditional on today's
 * number.
 *
 * Uncontrolled, like the iOS one: nothing outside the Deck cares which card is showing, so
 * the index here only drives the dots. Lift it when something does.
 */
export function Deck({
  pages,
  width,
  height,
  inset,
}: {
  pages: DeckPage[];
  width: number;
  height: number;
  inset: number;
  /** Accepted for parity with the iOS host; colors follow the shared app appearance. */
  scheme?: 'light' | 'dark';
}) {
  const colors = useCardColors();
  const [index, setIndex] = React.useState(0);

  const onScroll = React.useCallback(
    (e: { nativeEvent: { contentOffset: { x: number } } }) => {
      const next = Math.round(e.nativeEvent.contentOffset.x / width);
      setIndex((prev) => (prev === next ? prev : next));
    },
    [width]
  );

  return (
    <View style={{ width, height }}>
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        style={{ width, height }}>
        {pages.map((page) => (
          <View key={page.id} style={{ width, height, paddingHorizontal: inset }}>
            {page.render()}
          </View>
        ))}
      </ScrollView>
      <View style={styles.dots} pointerEvents="none">
        {pages.map((page, i) => (
          <View
            key={page.id}
            style={[styles.dot, { backgroundColor: i === index ? colors.dotActive : colors.dot }]}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dots: {
    position: 'absolute',
    bottom: 10,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 7,
  },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
});
