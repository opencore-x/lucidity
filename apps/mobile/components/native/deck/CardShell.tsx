import * as React from 'react';
import { VStack, HStack, Text, Image, Spacer, Button } from '@expo/ui/swift-ui';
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
} from '@/lib/ui/modifiers';
import {
  CARD_BG,
  CARD_RADIUS,
  CARD_FG,
  CARD_FG_MUTED,
  CARD_FG_FAINT,
  CARD_PADDING,
  CARD_BOTTOM_PADDING,
  type CardAction,
} from './cardTokens';

/**
 * The charcoal surface every Deck card sits on, plus the small eyebrow row (icon + label)
 * along its top edge.
 *
 * The card is dark in *both* color schemes on purpose. It's the one loud object on the
 * Dashboard — a statement board, not another grouped-list surface — and keeping it fixed means
 * cards never have to be scheme-aware: content is always light-on-dark. That's also what makes
 * a card portable to a WidgetKit timeline entry later, where the host background isn't ours to
 * choose.
 */
export * from './cardTokens';

type SFSymbol = React.ComponentProps<typeof Image>['systemName'];

export function CardShell({
  icon,
  eyebrow,
  trailing,
  action,
  spacing = 20,
  bottomPadding = CARD_BOTTOM_PADDING,
  children,
}: {
  icon: SFSymbol;
  /** Small all-caps label naming the card ("Attention", "Today"). */
  eyebrow: string;
  /** Optional right-aligned eyebrow text — a timestamp, a count. */
  trailing?: string;
  action: CardAction;
  spacing?: number;
  bottomPadding?: number;
  children: React.ReactNode;
}) {
  return (
    <VStack
      alignment="leading"
      spacing={spacing}
      modifiers={[
        padding({ top: CARD_PADDING, horizontal: CARD_PADDING, bottom: bottomPadding }),
        frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
        background(
          CARD_BG,
          shapes.roundedRectangle({ cornerRadius: CARD_RADIUS, roundedCornerStyle: 'continuous' })
        ),
      ]}>
      <HStack spacing={7} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        <Image systemName={icon} size={13} color={CARD_FG_MUTED} />
        <Text
          modifiers={[
            font({ size: 12, weight: 'semibold' }),
            foregroundStyle(CARD_FG_MUTED),
            lineLimit(1),
          ]}>
          {eyebrow.toUpperCase()}
        </Text>
        <Spacer />
        {trailing ? (
          <Text modifiers={[font({ size: 12 }), foregroundStyle(CARD_FG_FAINT), lineLimit(1)]}>
            {trailing}
          </Text>
        ) : null}
      </HStack>
      {children}
      <Button
        onPress={action.onPress}
        modifiers={[
          buttonStyle('plain'),
          disabled(action.pending ?? false),
          accessibilityLabel(
            action.pending ? (action.pendingLabel ?? 'Opening task') : action.label
          ),
        ]}>
        <HStack
          spacing={12}
          modifiers={[
            padding({ horizontal: 20, vertical: 12 }),
            frame({ minHeight: 48 }),
            background(CARD_FG, shapes.capsule()),
          ]}>
          <Text
            modifiers={[
              font({ size: 15, weight: 'semibold' }),
              foregroundStyle(CARD_BG),
              lineLimit(1),
              minimumScaleFactor(0.8),
            ]}>
            {action.pending ? (action.pendingLabel ?? 'Opening…') : action.label}
          </Text>
          <Image systemName="arrow.up.right" size={15} color={CARD_BG} />
        </HStack>
      </Button>
    </VStack>
  );
}
