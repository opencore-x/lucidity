import type { DeckCard, DeckPage } from './types';
import { useAttentionPages } from './cards/AttentionCard';
import { TodayCard } from './cards/TodayCard';
import { GitHubCard } from './cards/GitHubCard';

/**
 * Every card the Deck can show, in order (#320).
 *
 * This array is the whole extension point: a new card is a file under `cards/` plus an entry
 * here. It's a flat constant today because the set is fixed and shared by everyone — when the
 * card picker lands, this becomes the *catalogue* and the user's chosen ids/order get stored
 * separately, so keep `id`s stable from the start.
 *
 * Order is also hook order (see {@link useVisibleDeckCards}), so this must stay a module
 * constant — never build it conditionally or reorder it at runtime.
 */
export const DECK_CARDS: DeckCard[] = [
  // Several pages, not one: Lucid writes one to three boards depending on what the day holds,
  // so this entry expands rather than rendering a single card.
  { id: 'attention', title: 'Attention', usePages: useAttentionPages },
  { id: 'today', title: 'Today', render: () => <TodayCard /> },
  { id: 'github', title: 'GitHub', render: () => <GitHubCard /> },
];

/**
 * The pages the Deck should show right now — the catalogue expanded and filtered.
 *
 * Calls every card's `useIsAvailable` unconditionally and in `DECK_CARDS` order, which is what
 * keeps this legal under the rules of hooks — the array is a module constant, so the sequence of
 * hook calls is identical on every render even as the *result* changes. Filtering happens after
 * all of them have run, never by skipping one.
 *
 * That constraint is the reason availability is a hook on the card rather than a value computed
 * by the caller: it lets a card decide from live state without the Deck having to know what that
 * state is.
 */
export function useVisibleDeckPages(): DeckPage[] {
  // Both hook arrays are built by mapping the same module constant, so every hook runs on every
  // render in the same order regardless of what any of them return. Filtering happens after.
  const availability = DECK_CARDS.map((card) =>
    card.useIsAvailable ? card.useIsAvailable() : true
  );
  const expansions = DECK_CARDS.map((card) => (card.usePages ? card.usePages() : null));

  return DECK_CARDS.flatMap((card, i) => {
    if (!availability[i]) return [];
    const pages = expansions[i];
    if (pages) return pages;
    return card.render ? [{ id: card.id, title: card.title, render: card.render }] : [];
  });
}
