import * as React from 'react';
import { Host, TabView } from '@expo/ui/swift-ui';
import { frame, tabViewStyle } from '@/lib/ui/modifiers';
import type { DeckCard } from './types';

/** Width : height. Portrait — a card should own the screen above the fold, and at 4:3 it left a
 *  dead band under the shortcut row. See the note in `types.ts`. */
export const DECK_ASPECT = 3 / 4;

/** The Deck's *preferred* height for a given width. The caller caps this to the room actually
 *  available (see the Dashboard) — a SwiftUI page-style `TabView` is greedy about vertical space,
 *  so it always gets handed a fixed frame rather than being left to negotiate one. */
export function preferredDeckHeight(width: number): number {
  return Math.round(width / DECK_ASPECT);
}

/**
 * The Deck — a horizontally paged 4:3 surface holding the Dashboard's cards (#320).
 *
 * A native SwiftUI `TabView` in `.page` style, so the swipe physics, the rubber-banding and
 * the page dots are Apple's rather than ours. Uncontrolled (`defaultSelection`): a controlled
 * selection would round-trip over the bridge on every swipe for no gain, since nothing outside
 * the Deck cares which card is showing yet. When something does (deep-linking to a card, say),
 * lift it to `selection` + `onSelectionChange`.
 *
 * Brings its own `Host` because it lives in an RN ScrollView alongside other hosts, not inside
 * one big native tree.
 */
export function Deck({
  cards,
  width,
  height,
  scheme,
}: {
  cards: DeckCard[];
  width: number;
  /** Explicit, because the caller is the only thing that knows how much vertical room is left
   *  once the shortcut row and the floating tab bar have taken their share. */
  height: number;
  scheme: 'light' | 'dark';
}) {
  return (
    <Host style={{ width, height }} colorScheme={scheme}>
      <TabView
        defaultSelection={cards[0]?.id}
        modifiers={[
          frame({ width, height }),
          // 'always' — with one card the dots would otherwise vanish and the surface would
          // read as static. They're the only affordance telling you it pages.
          tabViewStyle({ type: 'page', indexDisplayMode: 'always' }),
        ]}>
        {cards.map((card) => (
          <TabView.Tab key={card.id} value={card.id} label={card.title}>
            {card.render()}
          </TabView.Tab>
        ))}
      </TabView>
    </Host>
  );
}
