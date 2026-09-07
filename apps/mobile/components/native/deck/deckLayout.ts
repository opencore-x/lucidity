/**
 * Deck geometry, shared by both platforms.
 *
 * Separate from `Deck.tsx` because `Deck.android.tsx` cannot import `./Deck` without
 * resolving to itself through Metro's platform extension.
 */

/** Width : height. Portrait, because a card should own the screen above the fold, and at 4:3
 *  it left a dead band under the shortcut row. */
export const DECK_ASPECT = 3 / 4;

/** The Deck's *preferred* height for a given width. The caller caps this to the room actually
 *  available: a SwiftUI page-style TabView is greedy about vertical space, so it always gets a
 *  fixed frame rather than being left to negotiate one. */
export function preferredDeckHeight(width: number): number {
  return Math.round(width / DECK_ASPECT);
}
