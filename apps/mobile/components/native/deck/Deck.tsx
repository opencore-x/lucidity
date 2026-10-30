import * as React from 'react';
import { View } from 'react-native';
import { Host, TabView, VStack } from '@expo/ui/swift-ui';
import { frame, ignoreSafeArea, padding, tabViewStyle } from '@/lib/ui/modifiers';
import { DeckPagination } from './DeckPagination';
import type { DeckPage } from './types';

export { DECK_ASPECT, preferredDeckHeight } from './deckLayout';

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
  /** Fixed portrait height derived from the visible card width. */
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
    // The dashboard's RN ScrollView owns navigation and keyboard insets. The pager creates its
    // own hosting views, so its pages must also ignore insets when returning from another screen.
    <View style={{ width }}>
      <Host style={{ width, height }} colorScheme={scheme} ignoreSafeArea="all">
        <TabView
          selection={selection}
          onSelectionChange={setSelected}
          modifiers={[
            frame({ width, height }),
            tabViewStyle({ type: 'page', indexDisplayMode: 'never' }),
          ]}>
          {pages.map((page) => (
            <TabView.Tab key={page.id} value={page.id} label={page.title}>
              <VStack
                modifiers={[
                  frame({ width: width - inset * 2, height }),
                  padding({ horizontal: inset }),
                  ignoreSafeArea(),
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
