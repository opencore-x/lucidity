import type * as React from 'react';

/**
 * One page of the Deck — the 4:3 swipeable surface on the Dashboard (#320).
 *
 * A card is deliberately just an id, a title and a SwiftUI subtree: adding one should be a new
 * file under `cards/` plus a line in `registry.tsx`, nothing else. The 4:3 frame and the card
 * chrome are supplied by {@link import('./Deck').Deck} and
 * {@link import('./CardShell').CardShell}, so a card only draws its own content.
 *
 * Cards are laid out at a fixed portrait ratio ({@link import('./Deck').DECK_ASPECT}) rather
 * than sizing to their content, so the Deck's height never jumps as you page. Worth knowing for
 * the eventual WidgetKit port: the iOS widget families don't match this ratio (systemLarge is
 * close to square), so a card's content should tolerate being re-boxed — don't pin anything to
 * an exact pixel height.
 */
export type DeckCard = {
  /** Stable identity — the TabView page value. Don't renumber these; selection is keyed on it. */
  id: string;
  /** Human name for the page. Not currently painted (the page style hides tab labels), but it's
   *  the accessibility label and the string the future card picker will list. */
  title: string;
  /** The card's SwiftUI subtree. Rendered inside the Deck's `Host`, so this must be @expo/ui
   *  swift-ui views — not React Native ones. */
  render: () => React.ReactNode;
};
