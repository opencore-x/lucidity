import * as React from 'react';
import { useRouter } from 'expo-router';
import { Host, ScrollView, HStack, VStack, Text, Image, Spacer } from '@expo/ui/swift-ui';
import {
  font,
  foregroundStyle,
  padding,
  frame,
  background,
  contentShape,
  shapes,
  onTapGesture,
  lineLimit,
  minimumScaleFactor,
} from '@/lib/ui/modifiers';
import { CARD_BG, CARD_FG, CARD_FG_MUTED } from './CardShell';

/**
 * The tile's INNER box, not its footprint.
 *
 * `padding` is applied after `frame` in the modifier chain below, and SwiftUI applies modifiers
 * outside-in — so the drawn squircle is `SQUIRCLE_SIZE + SQUIRCLE_PADDING * 2` across, i.e. 112pt
 * for the 88 named here. Anything doing width arithmetic against this constant is out by 24pt a
 * tile, which is a whole tile over four of them.
 */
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
const TILE_BG = CARD_BG;
const TILE_FG = CARD_FG;
/** Row height = the squircle plus the scroll view's vertical padding. */
export const JUMP_ROW_HEIGHT = SQUIRCLE_SIZE + 8;

type SFSymbol = React.ComponentProps<typeof Image>['systemName'];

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
export function JumpRow({
  scheme,
  inset,
  destinations = DESTINATIONS,
}: {
  scheme: 'light' | 'dark';
  inset: number;
  /** Defaults to the task groupings; pass `CAPTURE_DESTINATIONS` for the capture row. */
  destinations?: Destination[];
}) {
  return (
    <Host style={{ height: JUMP_ROW_HEIGHT }} colorScheme={scheme}>
      <JumpRowContent inset={inset} destinations={destinations} />
    </Host>
  );
}

/**
 * The row without its `Host`, for callers that are already inside a SwiftUI tree.
 *
 * The Tasks screen renders this as a row of its `List` (transparent background, zero row
 * insets) so the shortcuts sit above the results in the same scroll view. A nested `Host`
 * can't do that — it would be a React Native view inside a SwiftUI list, which is the
 * arrangement that red-screens.
 */
export function JumpRowContent({
  inset,
  destinations = DESTINATIONS,
  tileSize = SQUIRCLE_SIZE,
}: {
  inset: number;
  destinations?: Destination[];
  /**
   * Shrink the tiles so a known number of them fit a known width. Only worth passing where the
   * row can't bleed to the screen edge — inside a `List` row the viewport is the section card,
   * and four full-size tiles overflow it with nothing peeking to say the row scrolls.
   */
  tileSize?: number;
}) {
  const router = useRouter();

  return (
    <ScrollView axes="horizontal" showsIndicators={false}>
      <HStack spacing={SQUIRCLE_GAP} modifiers={[padding({ horizontal: inset, vertical: 4 })]}>
        {destinations.map((d) => (
          <Squircle
            key={d.id}
            label={d.label}
            icon={d.icon}
            count={d.count}
            tint={d.tint}
            size={tileSize}
            onPress={d.onPress ?? (() => router.push(d.href as Parameters<typeof router.push>[0]))}
          />
        ))}
      </HStack>
    </ScrollView>
  );
}

/** Icon pinned top-left, label bottom-left — the shape reads as a tile rather than a button,
 *  which is what keeps a row of them from looking like a toolbar. */
function Squircle({
  label,
  icon,
  count,
  tint,
  size = SQUIRCLE_SIZE,
  onPress,
}: {
  label: string;
  icon: SFSymbol;
  count?: number;
  tint?: string;
  size?: number;
  onPress: () => void;
}) {
  return (
    <VStack
      alignment="leading"
      spacing={0}
      modifiers={[
        frame({ width: size, height: size, alignment: 'topLeading' }),
        padding({ all: SQUIRCLE_PADDING }),
        // Explicit rounded background rather than `glassEffect`. On device both glassEffect's own
        // `shape: 'roundedRectangle'` and a following `clipShape` rendered hard square corners —
        // whereas `background(color, shapes.roundedRectangle(...))` is what visibly rounds the
        // attention card, so it's the recipe that's actually known to work here.
        background(
          TILE_BG,
          shapes.roundedRectangle({
            cornerRadius: SQUIRCLE_RADIUS,
            roundedCornerStyle: 'continuous',
          })
        ),
        contentShape(
          shapes.roundedRectangle({
            cornerRadius: SQUIRCLE_RADIUS,
            roundedCornerStyle: 'continuous',
          })
        ),
        onTapGesture(onPress),
      ]}>
      <HStack modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        <Image systemName={icon} size={19} color={tint ?? TILE_FG} />
        <Spacer />
        {count ? (
          <Text
            modifiers={[font({ size: 15, weight: 'semibold' }), foregroundStyle(CARD_FG_MUTED)]}>
            {String(count)}
          </Text>
        ) : null}
      </HStack>
      <Spacer />
      {/* Shrink-to-fit rather than wrap: "Milestones" is a hair wider than a tile's inner width,
          and a two-line label pushes the icon row off the top of the squircle. */}
      <Text
        modifiers={[
          font({ size: 13, weight: 'semibold' }),
          foregroundStyle(TILE_FG),
          lineLimit(1),
          minimumScaleFactor(0.75),
        ]}>
        {label}
      </Text>
    </VStack>
  );
}
