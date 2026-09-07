/**
 * The shortcut row's data and geometry, shared by both platforms.
 *
 * Separate from `JumpRow.tsx` because `JumpRow.android.tsx` cannot import `./JumpRow`:
 * Metro resolves the platform extension first, so that specifier comes back to the Android
 * file itself. A neutral module has no twin and either side can import it, which is also
 * what keeps one destination list rather than two that drift.
 */
import type { Image } from '@expo/ui/swift-ui';
import * as React from 'react';
import { CARD_BG, CARD_FG } from './cardTokens';

// A type-only import, so it is erased before the bundle and never reaches Android.
type SFSymbol = React.ComponentProps<typeof Image>['systemName'];

/** The tile takes the card's charcoal, so a shortcut reads as a small sibling of a card. */
export const TILE_BG = CARD_BG;
export const TILE_FG = CARD_FG;

export const SQUIRCLE_SIZE = 88;
export const SQUIRCLE_PADDING = 12;
export const SQUIRCLE_RADIUS = 20;
/** Gap between tiles. Exported so a caller sizing tiles to a known width can do the arithmetic. */
export const SQUIRCLE_GAP = 12;

/** What one tile actually occupies in the row. */
export function squircleFootprint(size: number) {
  return size + SQUIRCLE_PADDING * 2;
}
/** Same charcoal as the Deck cards — the shortcuts read as siblings of the board above them. */
/** Row height = the squircle plus the scroll view's vertical padding. */
export const JUMP_ROW_HEIGHT = SQUIRCLE_SIZE + 8;

export type Destination = {
  id: string;
  label: string;
  icon: SFSymbol;
  /** Where the tile goes. Omit it for a tile that acts on this screen instead — see `onPress`. */
  href?: string;
  /**
   * Do something here rather than navigate (the Tasks screen's "Add task" tile opens the
   * composer). Takes precedence over `href`; one or the other has to be set.
   */
  onPress?: () => void;
  /** Icon colour, for a tile that wants to read as an action rather than a place. */
  tint?: string;
  /**
   * Optional number in the tile's top-right corner.
   *
   * The rule is that a tile's number is the arithmetic its own destination does, so it can never
   * disagree with what you find when you tap it — Today is overdue-plus-due-today, Inbox is every
   * unfiled open task, Projects and Milestones are what those screens list. Zero is treated as
   * absent, which is the whole of the "don't show a number for nothing" idea that survives.
   *
   * That last part is a change: these used to mean "this many things want you", on the theory
   * that a tile which always shows a number stops being read. Consistency won — a row where two
   * tiles are numbered and two aren't reads as data missing, not as restraint.
   */
  count?: number;
};

/**
 * The three ways to group your tasks (#320).
 *
 * Today, Projects and Milestones — the heading above the row ("Tasks grouped by") is what gives
 * them their common shape, so anything added here should be another *grouping* of tasks rather
 * than just another destination. Notes used to sit here and was dropped for exactly that reason:
 * a note isn't a task. It's still reachable from the tab bar's overflow menu.
 *
 * Today and Milestones are routes inside the Dashboard's own stack, so they push with the tab bar
 * intact and a working back button. Projects is the exception — it owns a tab, so tapping it
 * switches tabs rather than pushing. `MenuPanel` already links it the same way.
 *
 * Since GH #96 that overflow menu reaches these routes too. That's deliberate, not a leftover:
 * the menu is the way in from anywhere in the app, and these stay because the Dashboard is where
 * you land and shouldn't make you open a menu to get moving. `MenuPanel`'s list is the superset —
 * it keeps Notes — so the two aren't identical by design.
 */
// Exported so `JumpRow.android.tsx` renders the same list rather than keeping a copy that
// silently drifts the first time a shortcut is added.
export const DESTINATIONS: Destination[] = [
  { id: 'today', label: 'Today', icon: 'sun.max.fill', href: '/today' },
  { id: 'projects', label: 'Projects', icon: 'folder.fill', href: '/projects' },
  { id: 'milestones', label: 'Milestones', icon: 'flag.fill', href: '/milestones' },
];

/**
 * Things you *put in*, as opposed to ways of slicing what's already there.
 *
 * Kept as a separate row under its own heading rather than appended to DESTINATIONS,
 * because that row's heading ("Tasks grouped by") is a promise about what's in it — the
 * same reason Notes was moved out of it. A journal entry isn't a grouping of tasks either.
 * Notes belongs here too whenever someone wants it back on the Dashboard.
 */
export const CAPTURE_DESTINATIONS: Destination[] = [
  { id: 'journal', label: 'Journal', icon: 'mic.fill', href: '/journal' },
];

/**
 * Horizontally scrollable row of squircle shortcuts under the Deck.
 *
 * Scrollable rather than a fixed three-up grid because the set is meant to grow — the layout
 * shouldn't have to be renegotiated the first time a fourth destination earns a spot.
 */
