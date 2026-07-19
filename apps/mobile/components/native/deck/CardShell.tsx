import * as React from 'react';
import { VStack, HStack, Text, Image, Spacer } from '@expo/ui/swift-ui';
import { font, foregroundStyle, padding, frame, background, shapes } from '@/lib/ui/modifiers';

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
export const CARD_BG = '#1C1C1E';
export const CARD_RADIUS = 28;
/** Primary/secondary/tertiary text on the charcoal. */
export const CARD_FG = '#FFFFFF';
export const CARD_FG_MUTED = 'rgba(255,255,255,0.62)';
export const CARD_FG_FAINT = 'rgba(255,255,255,0.38)';

type SFSymbol = React.ComponentProps<typeof Image>['systemName'];

export function CardShell({
  icon,
  eyebrow,
  trailing,
  children,
}: {
  icon: SFSymbol;
  /** Small all-caps label naming the card ("Attention", "Today"). */
  eyebrow: string;
  /** Optional right-aligned eyebrow text — a timestamp, a count. */
  trailing?: string;
  children: React.ReactNode;
}) {
  return (
    <VStack
      alignment="leading"
      spacing={14}
      modifiers={[
        frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
        padding({ all: 22 }),
        background(CARD_BG, shapes.roundedRectangle({ cornerRadius: CARD_RADIUS, roundedCornerStyle: 'continuous' })),
      ]}>
      <HStack spacing={7} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        <Image systemName={icon} size={13} color={CARD_FG_MUTED} />
        <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle(CARD_FG_MUTED)]}>
          {eyebrow.toUpperCase()}
        </Text>
        <Spacer />
        {trailing ? (
          <Text modifiers={[font({ size: 12 }), foregroundStyle(CARD_FG_FAINT)]}>{trailing}</Text>
        ) : null}
      </HStack>
      {children}
    </VStack>
  );
}
