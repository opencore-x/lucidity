import { useDeckCardLayout } from '@/components/native/deck/DeckCardLayout';
import { Text } from '@expo/ui/swift-ui';
import { font as systemFont } from '@expo/ui/swift-ui/modifiers';
import {
  accessibilityLabel,
  font,
  foregroundStyle,
  frame,
  kerning,
  lineLimit,
  minimumScaleFactor,
} from '@/lib/ui/modifiers';
import type { StyledCardStatement } from '@/lib/dashboardCards';
import {
  CARD_TEXT_SIZE,
  CARD_TEXT_LINES,
  CARD_TEXT_MIN_SCALE,
  CARD_SYMBOL_SIZE,
  CARD_SYMBOLS,
} from './cardTokens';
import { useCardColors } from './useCardColors';

/** Large, readable prose with a bounded height so the action always has room. */
export function CardStatement({ children }: { children: string | StyledCardStatement }) {
  const colors = useCardColors();
  const tile = useDeckCardLayout();
  // Keep the native Text as a container in every state. Switching from a raw text prop to
  // nested runs can leave Expo's previous loading text attached to the loaded sentence.
  const segments =
    typeof children === 'string' ? [{ text: children, emphasis: true }] : children.segments;
  return (
    <Text
      key="statement-runs"
      modifiers={[
        font({ size: tile ? 26 : CARD_TEXT_SIZE, weight: 'bold' }),
        foregroundStyle(colors.foreground),
        kerning(-0.8),
        lineLimit(CARD_TEXT_LINES),
        minimumScaleFactor(CARD_TEXT_MIN_SCALE),
        accessibilityLabel(typeof children === 'string' ? children : children.text),
        frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
      ]}>
      {segments.map((segment, index) => {
        if ('symbol' in segment) {
          const symbol = CARD_SYMBOLS[segment.symbol];
          return (
            <Text
              key={index}
              modifiers={[
                // The clock's system-font ink is smaller and lower than the sun's at
                // the same point size. Match their visible height and optical center.
                systemFont({
                  size: tile
                    ? segment.symbol === 'clock'
                      ? 31
                      : 23
                    : segment.symbol === 'clock'
                      ? 40
                      : CARD_SYMBOL_SIZE,
                  weight: 'medium',
                }),
                foregroundStyle(colors[symbol.color]),
              ]}>
              {symbol.text}
            </Text>
          );
        }
        return (
          <Text
            key={index}
            modifiers={[foregroundStyle(segment.emphasis ? colors.foreground : colors.muted)]}>
            {segment.text}
          </Text>
        );
      })}
    </Text>
  );
}
