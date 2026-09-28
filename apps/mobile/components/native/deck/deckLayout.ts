/**
 * Deck geometry, shared by both platforms.
 *
 * Separate from `Deck.tsx` because `Deck.android.tsx` cannot import `./Deck` without
 * resolving to itself through Metro's platform extension.
 */

/** Width : height. Portrait, because a card should own the screen above the fold, and at 4:3
 *  it left a dead band under the shortcut row. */
export const DECK_ASPECT = 3 / 4;

/** Fixed height for the visible card width; shorter screens scroll instead of squashing it. */
export function preferredDeckHeight(width: number): number {
  return Math.round(width / DECK_ASPECT);
}
