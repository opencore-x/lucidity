import * as React from 'react';
import { useRouter } from 'expo-router';
import { Host, ScrollView, HStack, VStack, Text, Image, Spacer, GlassEffectContainer } from '@expo/ui/swift-ui';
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

export const SQUIRCLE_SIZE = 112;
export const SQUIRCLE_RADIUS = 26;
/** Same charcoal as the Deck cards — the shortcuts read as siblings of the board above them. */
const TILE_BG = CARD_BG;
const TILE_FG = CARD_FG;
/** Row height = the squircle plus the vertical padding the scroll view needs to not clip glass. */
export const JUMP_ROW_HEIGHT = SQUIRCLE_SIZE + 8;

type SFSymbol = React.ComponentProps<typeof Image>['systemName'];

type Destination = { id: string; label: string; icon: SFSymbol; href: string };

/**
 * The three places that used to be tabs (#320).
 *
 * Milestones, Notes and Today lost their tab slots when the bar became
 * Dashboard · Projects · Code · Lucid (+ Search in its own pod), and landed here as glass
 * squircles instead. They're routes inside the Dashboard's own stack, so tapping one pushes with
 * the tab bar intact and a working back button — they're destinations now, not peers.
 */
const DESTINATIONS: Destination[] = [
  { id: 'today', label: 'Today', icon: 'sun.max.fill', href: '/today' },
  { id: 'milestones', label: 'Milestones', icon: 'flag.fill', href: '/milestones' },
  { id: 'notes', label: 'Notes', icon: 'note.text', href: '/notes' },
];

/**
 * Horizontally scrollable row of squircle shortcuts under the Deck.
 *
 * Scrollable rather than a fixed three-up grid because the set is meant to grow — the layout
 * shouldn't have to be renegotiated the first time a fourth destination earns a spot.
 * Wrapped in a `GlassEffectContainer` so neighbouring squircles blend at the edges the way
 * iOS 26 glass is supposed to, instead of reading as three unrelated plates.
 */
export function JumpRow({ scheme, inset }: { scheme: 'light' | 'dark'; inset: number }) {
  const router = useRouter();

  return (
    <Host style={{ height: JUMP_ROW_HEIGHT }} colorScheme={scheme}>
      <ScrollView axes="horizontal" showsIndicators={false}>
        <GlassEffectContainer spacing={12}>
          <HStack spacing={12} modifiers={[padding({ horizontal: inset, vertical: 4 })]}>
            {DESTINATIONS.map((d) => (
              <Squircle
                key={d.id}
                label={d.label}
                icon={d.icon}
                onPress={() => router.push(d.href as Parameters<typeof router.push>[0])}
              />
            ))}
          </HStack>
        </GlassEffectContainer>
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
        padding({ all: 14 }),
        // Explicit rounded background rather than `glassEffect`. On device both glassEffect's own
        // `shape: 'roundedRectangle'` and a following `clipShape` rendered hard square corners —
        // whereas `background(color, shapes.roundedRectangle(...))` is what visibly rounds the
        // notice card, so it's the recipe that's actually known to work here.
        background(TILE_BG, shapes.roundedRectangle({ cornerRadius: SQUIRCLE_RADIUS, roundedCornerStyle: 'continuous' })),
        contentShape(shapes.roundedRectangle({ cornerRadius: SQUIRCLE_RADIUS, roundedCornerStyle: 'continuous' })),
        onTapGesture(onPress),
      ]}>
      <Image systemName={icon} size={22} color={TILE_FG} />
      <Spacer />
      <Text modifiers={[font({ size: 15, weight: 'semibold' }), foregroundStyle(TILE_FG)]}>
        {label}
      </Text>
    </VStack>
  );
}
