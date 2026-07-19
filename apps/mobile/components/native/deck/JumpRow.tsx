import * as React from 'react';
import { useRouter } from 'expo-router';
import { Host, ScrollView, HStack, VStack, Text, Image, Spacer, GlassEffectContainer } from '@expo/ui/swift-ui';
import {
  font,
  padding,
  frame,
  glassEffect,
  containerShape,
  contentShape,
  shapes,
  onTapGesture,
} from '@/lib/ui/modifiers';

export const SQUIRCLE_SIZE = 112;
export const SQUIRCLE_RADIUS = 26;
const SQUIRCLE_SHAPE = shapes.roundedRectangle({
  cornerRadius: SQUIRCLE_RADIUS,
  roundedCornerStyle: 'continuous',
});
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
    // The wrapper exists only to carry the container shape. `glassEffect`'s own `shape` prop takes
    // a bare name with no radius, which is why 'roundedRectangle' rendered hard square corners on
    // device — and a following `clipShape` didn't rescue it either. `containerShape` *does* take a
    // real shape with a radius, and 'containerRelativeShape' resolves the glass against the
    // nearest ancestor that set one. Hence: radius on the parent, glass on the child.
    <VStack
      modifiers={[containerShape(SQUIRCLE_SHAPE)]}>
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[
          frame({ width: SQUIRCLE_SIZE, height: SQUIRCLE_SIZE, alignment: 'topLeading' }),
          padding({ all: 14 }),
          glassEffect({
            glass: { variant: 'regular', interactive: true },
            shape: 'containerRelativeShape',
          }),
          contentShape(SQUIRCLE_SHAPE),
          onTapGesture(onPress),
        ]}>
        {/* No explicit foreground: glass is translucent, so the icon and label have to follow the
            scheme's default label color the way PillButton's do, not a baked-in white. */}
        <Image systemName={icon} size={22} />
        <Spacer />
        <Text modifiers={[font({ size: 15, weight: 'semibold' })]}>{label}</Text>
      </VStack>
    </VStack>
  );
}
