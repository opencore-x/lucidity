import type { DeckCard } from './types';
import { AttentionCard, useAttentionAvailable } from './cards/AttentionCard';
import { TodayCard } from './cards/TodayCard';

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
  {
    id: 'attention',
    title: 'Attention',
    render: () => <AttentionCard />,
    useIsAvailable: useAttentionAvailable,
  },
  { id: 'today', title: 'Today', render: () => <TodayCard /> },
];

/**
 * The cards that actually have something to show right now.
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
export function useVisibleDeckCards(): DeckCard[] {
  const availability = DECK_CARDS.map((card) => (card.useIsAvailable ? card.useIsAvailable() : true));
  return DECK_CARDS.filter((_, i) => availability[i]);
}
