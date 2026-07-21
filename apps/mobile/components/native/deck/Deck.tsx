import * as React from 'react';
import { Host, TabView, VStack } from '@expo/ui/swift-ui';
import { frame, padding, tabViewStyle } from '@/lib/ui/modifiers';
import type { DeckPage } from './types';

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
 * The Deck — a horizontally paged portrait surface holding the Dashboard's cards (#320).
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
  return (
    <Host style={{ width, height }} colorScheme={scheme}>
      <TabView
        defaultSelection={pages[0]?.id}
        modifiers={[
          frame({ width, height }),
          // 'always' — with a single page the dots would otherwise vanish and the surface would
          // read as static. They're the only affordance telling you it pages, and the page count
          // varies run to run, so it can't be conditional on today's number.
          tabViewStyle({ type: 'page', indexDisplayMode: 'always' }),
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
  );
}
