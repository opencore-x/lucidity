import { useDeckCardLayout } from '@/components/native/deck/DeckCardLayout';
import * as React from 'react';
import { VStack, HStack, Text, Image, Spacer, Button, ProgressView } from '@expo/ui/swift-ui';
// SF Symbols need a system font weight; the brand font helper resolves text families instead.
import { font as symbolFont } from '@expo/ui/swift-ui/modifiers';
import {
  font,
  foregroundStyle,
  padding,
  frame,
  background,
  shapes,
  buttonStyle,
  disabled,
  accessibilityLabel,
  lineLimit,
  minimumScaleFactor,
  controlSize,
  tint,
} from '@/lib/ui/modifiers';
import { CARD_RADIUS, CARD_PADDING, CARD_BOTTOM_PADDING, type CardAction } from './cardTokens';
import { useCardColors } from './useCardColors';
import { useCardInfo } from './CardInfoContext';

/** A shared card surface with a bottom action and information control. */
export * from './cardTokens';

type SFSymbol = React.ComponentProps<typeof Image>['systemName'];

export function CardShell({
  icon,
  eyebrow,
  trailing,
  action,
  spacing = 20,
  children,
}: {
  icon: SFSymbol | React.ReactElement;
  /** Small all-caps label naming the card ("Attention", "Today"). */
  eyebrow: string;
  /** Optional right-aligned eyebrow text — a timestamp, a count. */
  trailing?: string;
  action: CardAction;
  spacing?: number;
  children: React.ReactNode;
}) {
  const colors = useCardColors();
  const tile = useDeckCardLayout();
  const info = useCardInfo();
  const busy = !!(action.pending || action.busy);
  const actionLabel = busy ? (action.pendingLabel ?? 'Opening…') : action.label;
  return (
    <VStack
      alignment="leading"
      spacing={tile ? Math.min(spacing, 12) : spacing}
      modifiers={[
        padding({
          top: tile ? 16 : CARD_PADDING,
          horizontal: tile ? 16 : CARD_PADDING,
          bottom: tile ? 16 : CARD_BOTTOM_PADDING,
        }),
        frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
        background(
          colors.background,
          shapes.roundedRectangle({ cornerRadius: CARD_RADIUS, roundedCornerStyle: 'continuous' })
        ),
      ]}>
      <HStack spacing={7} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        {typeof icon === 'string' ? (
          <Image systemName={icon} size={13} color={colors.muted} />
        ) : (
          icon
        )}
        <Text
          modifiers={[
            font({ size: 12, weight: 'semibold' }),
            foregroundStyle(colors.muted),
            lineLimit(1),
          ]}>
          {eyebrow.toUpperCase()}
        </Text>
        <Spacer />
        {trailing ? (
          <Text modifiers={[font({ size: 12 }), foregroundStyle(colors.faint), lineLimit(1)]}>
            {trailing}
          </Text>
        ) : null}
      </HStack>
      <VStack
        alignment="leading"
        spacing={0}
        modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' })]}>
        {children}
      </VStack>
      <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
        <Button
          onPress={action.onPress}
          modifiers={[
            buttonStyle('plain'),
            disabled(action.pending ?? false),
            accessibilityLabel(actionLabel),
          ]}>
          <HStack
            spacing={12}
            modifiers={[
              padding({ horizontal: tile ? 12 : 20, vertical: 12 }),
              frame({ minHeight: 48 }),
              background(colors.foreground, shapes.capsule()),
            ]}>
            <Text
              modifiers={[
                font({ size: tile ? 13 : 15, weight: 'semibold' }),
                foregroundStyle(colors.background),
                lineLimit(1),
                minimumScaleFactor(0.8),
              ]}>
              {actionLabel}
            </Text>
            {busy ? (
              <ProgressView
                modifiers={[
                  controlSize('small'),
                  tint(colors.background),
                  frame({ width: 16, height: 16 }),
                ]}
              />
            ) : (
              <Image systemName="arrow.up.right" size={15} color={colors.background} />
            )}
          </HStack>
        </Button>
        <Spacer />
        {info ? (
          <Button
            onPress={info}
            modifiers={[buttonStyle('plain'), accessibilityLabel(`About ${eyebrow}`)]}>
            <Image
              systemName="info.circle"
              color={colors.muted}
              modifiers={[
                symbolFont({ size: 20, weight: 'medium' }),
                frame({ width: 44, height: 44 }),
              ]}
            />
          </Button>
        ) : null}
      </HStack>
    </VStack>
  );
}
