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
/** One rendered page of the Deck. What {@link import('./Deck').Deck} actually pages through,
 *  after the catalogue below has been expanded. */
export type DeckPage = {
  id: string;
  title: string;
  render: () => React.ReactNode;
};

export type DeckCard = {
  /** Stable identity — the TabView page value. Don't renumber these; selection is keyed on it. */
  id: string;
  /** Human name for the page. Not currently painted (the page style hides tab labels), but it's
   *  the accessibility label and the string the future card picker will list. */
  title: string;
  /** The card's SwiftUI subtree, for an entry that is exactly one page. Rendered inside the
   *  Deck's `Host`, so this must be @expo/ui swift-ui views — not React Native ones.
   *  Mutually exclusive with {@link usePages}. */
  render?: () => React.ReactNode;
  /**
   * For an entry that becomes *several* pages — the attention boards, where Lucid decides how
   * many the day warrants (#320). Returns one page per card, each with its own stable id.
   *
   * A hook for the same reason `useIsAvailable` is: the count comes from live state. Same
   * constraint too — it's called unconditionally in registry order, so the catalogue must stay
   * a module constant. Returning an empty array is how a multi-page entry says "nothing", which
   * is why such an entry doesn't also need `useIsAvailable`.
   */
  usePages?: () => DeckPage[];
  /**
   * Whether this card has anything worth a page right now. Omit and the card is always shown.
   *
   * A card that would render an empty state should return false here instead: the Deck is
   * finite attention, and a page saying "nothing to report" spends a swipe to tell you nothing.
   * Better to drop out and let a card with something to say take the slot.
   *
   * It's a hook, so a card can decide from live state (the attention store, a query). That makes
   * hook order a real constraint — see {@link import('./registry').useVisibleDeckCards}.
   */
  useIsAvailable?: () => boolean;
};
