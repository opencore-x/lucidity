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
import { useCardColors } from './useCardColors';
import {
  SQUIRCLE_SIZE,
  SQUIRCLE_PADDING,
  SQUIRCLE_RADIUS,
  SQUIRCLE_GAP,
  JUMP_ROW_HEIGHT,
  DESTINATIONS,
  type Destination,
} from './destinations';

export * from './destinations';

/**
 * The tile's INNER box, not its footprint.
 *
 * `padding` is applied after `frame` in the modifier chain below, and SwiftUI applies modifiers
 * outside-in — so the drawn squircle is `SQUIRCLE_SIZE + SQUIRCLE_PADDING * 2` across, i.e. 112pt
 * for the 88 named here. Anything doing width arithmetic against this constant is out by 24pt a
 * tile, which is a whole tile over four of them.
 */

type SFSymbol = React.ComponentProps<typeof Image>['systemName'];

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
  surface = 'page',
}: {
  inset: number;
  destinations?: Destination[];
  /**
   * Shrink the tiles so a known number of them fit a known width. Only worth passing where the
   * row can't bleed to the screen edge — inside a `List` row the viewport is the section card,
   * and four full-size tiles overflow it with nothing peeking to say the row scrolls.
   */
  tileSize?: number;
  /** Use a contrasting fill when embedded in a grouped list. */
  surface?: 'page' | 'grouped';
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
            surface={surface}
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
  surface,
}: {
  label: string;
  icon: SFSymbol;
  count?: number;
  tint?: string;
  size?: number;
  onPress: () => void;
  surface: 'page' | 'grouped';
}) {
  const colors = useCardColors();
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
          surface === 'grouped' ? colors.groupedBackground : colors.background,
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
        <Image systemName={icon} size={19} color={tint ?? colors.foreground} />
        <Spacer />
        {count ? (
          <Text modifiers={[font({ size: 15, weight: 'semibold' }), foregroundStyle(colors.muted)]}>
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
          foregroundStyle(colors.foreground),
          lineLimit(1),
          minimumScaleFactor(0.75),
        ]}>
        {label}
      </Text>
    </VStack>
  );
}
