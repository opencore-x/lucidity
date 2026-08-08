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
} from '@/lib/ui/modifiers';
import { CARD_BG, CARD_FG } from './CardShell';

export const SQUIRCLE_SIZE = 88;
export const SQUIRCLE_RADIUS = 20;
/** Same charcoal as the Deck cards — the shortcuts read as siblings of the board above them. */
const TILE_BG = CARD_BG;
const TILE_FG = CARD_FG;
/** Row height = the squircle plus the scroll view's vertical padding. */
export const JUMP_ROW_HEIGHT = SQUIRCLE_SIZE + 8;

type SFSymbol = React.ComponentProps<typeof Image>['systemName'];

export type Destination = { id: string; label: string; icon: SFSymbol; href: string };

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
const DESTINATIONS: Destination[] = [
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
  const router = useRouter();

  return (
    <Host style={{ height: JUMP_ROW_HEIGHT }} colorScheme={scheme}>
      <ScrollView axes="horizontal" showsIndicators={false}>
        <HStack spacing={12} modifiers={[padding({ horizontal: inset, vertical: 4 })]}>
          {destinations.map((d) => (
            <Squircle
              key={d.id}
              label={d.label}
              icon={d.icon}
              onPress={() => router.push(d.href as Parameters<typeof router.push>[0])}
            />
          ))}
        </HStack>
      </ScrollView>
    </Host>
  );
}

/** Icon pinned top-left, label bottom-left — the shape reads as a tile rather than a button,
 *  which is what keeps a row of them from looking like a toolbar. */
function Squircle({
  label,
  icon,
  onPress,
}: {
  label: string;
  icon: SFSymbol;
  onPress: () => void;
}) {
  return (
    <VStack
      alignment="leading"
      spacing={0}
      modifiers={[
        frame({ width: SQUIRCLE_SIZE, height: SQUIRCLE_SIZE, alignment: 'topLeading' }),
        padding({ all: 12 }),
        // Explicit rounded background rather than `glassEffect`. On device both glassEffect's own
        // `shape: 'roundedRectangle'` and a following `clipShape` rendered hard square corners —
        // whereas `background(color, shapes.roundedRectangle(...))` is what visibly rounds the
        // attention card, so it's the recipe that's actually known to work here.
        background(TILE_BG, shapes.roundedRectangle({ cornerRadius: SQUIRCLE_RADIUS, roundedCornerStyle: 'continuous' })),
        contentShape(shapes.roundedRectangle({ cornerRadius: SQUIRCLE_RADIUS, roundedCornerStyle: 'continuous' })),
        onTapGesture(onPress),
      ]}>
      <Image systemName={icon} size={19} color={TILE_FG} />
      <Spacer />
      <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(TILE_FG)]}>
        {label}
      </Text>
    </VStack>
  );
}
