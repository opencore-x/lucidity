import * as React from 'react';
import type { DeckCard } from './types';
import { NoticeCard } from './cards/NoticeCard';
import { TodayCard } from './cards/TodayCard';

/**
 * Every card the Deck can show, in order (#320).
 *
 * This array is the whole extension point: a new card is a file under `cards/` plus an entry
 * here. It's a flat constant today because the set is fixed and shared by everyone — when the
 * card picker lands, this becomes the *catalogue* and the user's chosen ids/order get stored
 * separately, so keep `id`s stable from the start.
 */
export const DECK_CARDS: DeckCard[] = [
  { id: 'notice', title: 'Notice', render: () => <NoticeCard /> },
  { id: 'today', title: 'Today', render: () => <TodayCard /> },
];
