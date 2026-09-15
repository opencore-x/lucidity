import * as React from 'react';
import { ScrollView, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useColorScheme } from '@/hooks/useColorScheme';
import { DeckPagination } from './DeckPagination';
import type { DeckPage } from './types';

export { DECK_ASPECT, preferredDeckHeight } from './deckLayout';

/**
 * Android twin of the Deck, the horizontally paged card surface on the Dashboard.
 *
 * The iOS one is a SwiftUI `TabView` in page style, so the swipe physics, the rubber-banding
 * are Apple's. Android uses a paging `ScrollView` for a full-width swipe and snapping.
 * Both platforms render the same accessible page control below the card, with native glass
 * on supported iPhones and a tonal capsule elsewhere.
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
 * Selection follows a stable page ID so removal and reordering cannot leave the pager
 * pointing beyond its content.
 */
export function Deck({
  pages,
  width,
  height,
  inset,
  scheme,
}: {
  pages: DeckPage[];
  width: number;
  height: number;
  inset: number;
  /** Defaults to the shared app appearance. */
  scheme?: 'light' | 'dark';
}) {
  const { colorScheme } = useColorScheme();
  const reduceMotion = useReducedMotion();
  const [selected, setSelected] = React.useState(pages[0]?.id);
  const index = Math.max(
    0,
    pages.findIndex((page) => page.id === selected)
  );
  const scroll = React.useRef<ScrollView>(null);
  const ids = pages.map((page) => page.id).join(',');
  const geometry = React.useRef({ ids, width });
  React.useEffect(() => {
    const changed = geometry.current.ids !== ids || geometry.current.width !== width;
    scroll.current?.scrollTo({ x: index * width, animated: !changed && !reduceMotion });
    geometry.current = { ids, width };
  }, [ids, width, index, reduceMotion]);
  const selection = pages[index]?.id;
  if (selected !== selection) setSelected(selection);

  const onScroll = React.useCallback(
    (e: { nativeEvent: { contentOffset: { x: number } } }) => {
      const next = Math.round(e.nativeEvent.contentOffset.x / width);
      if (pages[next]) setSelected(pages[next].id);
    },
    [width, pages]
  );

  return (
    <View style={{ width }}>
      <ScrollView
        ref={scroll}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScroll}
        scrollEventThrottle={16}
        style={{ width, height, flexGrow: 0 }}>
        {pages.map((page) => (
          <View key={page.id} style={{ width, height, paddingHorizontal: inset }}>
            {page.render()}
          </View>
        ))}
      </ScrollView>
      <DeckPagination
        pages={pages}
        index={index}
        onSelect={(next) => setSelected(pages[next]?.id)}
        scheme={scheme ?? colorScheme}
      />
    </View>
  );
}
