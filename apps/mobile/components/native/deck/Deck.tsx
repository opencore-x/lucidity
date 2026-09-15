import * as React from 'react';
import { View } from 'react-native';
import { Host, TabView, VStack } from '@expo/ui/swift-ui';
import { frame, padding, tabViewStyle } from '@/lib/ui/modifiers';
import { DeckPagination } from './DeckPagination';
import type { DeckPage } from './types';

export * from './deckLayout';

/**
 * The Deck — a horizontally paged portrait surface holding the Dashboard's cards (#320).
 *
 * A native SwiftUI `TabView` in `.page` style keeps the platform's swipe physics.
 * Selection is keyed by page identity, so reordering preserves the visible card and
 * removing it selects an existing page.
 *
 * Brings its own `Host` because it lives in an RN ScrollView alongside other hosts, not inside
 * one big native tree.
 */
export function Deck({
  pages,
  width,
  height,
  inset,
  scheme,
}: {
  pages: DeckPage[];
  /** Full width of the paging surface — the swipe runs edge-to-edge across this, not the card. */
  width: number;
  /** Explicit, because the caller is the only thing that knows how much vertical room is left
   *  once the shortcut row and the floating tab bar have taken their share. */
  height: number;
  /** Transparent side margin applied *inside* each page. The card reads centered at rest, but
   *  because the margin lives on the page rather than on an outer container, a swipe carries the
   *  card all the way to the screen edge and the neighbour peeks past a gap — instead of the swipe
   *  clipping inside an inset container (#329). */
  inset: number;
  scheme: 'light' | 'dark';
}) {
  const [selected, setSelected] = React.useState(pages[0]?.id);
  const selection = pages.some((page) => page.id === selected) ? selected : pages[0]?.id;
  if (selected !== selection) setSelected(selection);
  return (
    // `ignoreSafeArea` is load-bearing, and only during a scroll. A host's container safe area is
    // its frame's overlap with the screen's, so it changes every frame the Deck spends crossing
    // the nav bar — and SwiftUI answers each change with an animated relayout that the RN scroll
    // view knows nothing about. The card then slides down out of its own frame, and since a host
    // doesn't clip, it lands on the heading and the shortcut row below. Measured on the sim: the
    // gap from the card's bottom edge to the first tile is a steady 147px and drops to 15px for
    // ~6 frames on the way past the bar. The frame is the whole layout here; nothing in the Deck
    // wants a safe area.
    <View style={{ width }}>
      <Host style={{ width, height }} colorScheme={scheme} ignoreSafeArea="container">
        <TabView
          selection={selection}
          onSelectionChange={setSelected}
          modifiers={[
            frame({ width, height }),
            tabViewStyle({ type: 'page', indexDisplayMode: 'never' }),
          ]}>
          {pages.map((page) => (
            <TabView.Tab key={page.id} value={page.id} label={page.title}>
              {/* Inset first (hugs the card), then fill the page — so the card sits `inset` from each
                page edge and is centered, while the page itself still spans the full width. */}
              <VStack
                modifiers={[
                  padding({ horizontal: inset }),
                  frame({ maxWidth: Infinity, maxHeight: Infinity }),
                ]}>
                {page.render()}
              </VStack>
            </TabView.Tab>
          ))}
        </TabView>
      </Host>
      <DeckPagination
        pages={pages}
        index={Math.max(
          0,
          pages.findIndex((page) => page.id === selection)
        )}
        onSelect={(index) => setSelected(pages[index]?.id)}
        scheme={scheme}
      />
    </View>
  );
}
