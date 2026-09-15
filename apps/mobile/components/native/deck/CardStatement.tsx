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
  CARD_FG,
  CARD_FG_MUTED,
  CARD_TEXT_SIZE,
  CARD_TEXT_LINES,
  CARD_TEXT_MIN_SCALE,
  CARD_SYMBOL_SIZE,
  CARD_SYMBOLS,
} from './cardTokens';

/** Large, readable prose with a bounded height so the action always has room. */
export function CardStatement({ children }: { children: string | StyledCardStatement }) {
  return (
    <Text
      modifiers={[
        font({ size: CARD_TEXT_SIZE, weight: 'bold' }),
        foregroundStyle(CARD_FG),
        kerning(-0.8),
        lineLimit(CARD_TEXT_LINES),
        minimumScaleFactor(CARD_TEXT_MIN_SCALE),
        accessibilityLabel(typeof children === 'string' ? children : children.text),
        frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
      ]}>
      {typeof children === 'string'
        ? children
        : children.segments.map((segment, index) => {
            if ('symbol' in segment) {
              const symbol = CARD_SYMBOLS[segment.symbol];
              return (
                <Text
                  key={index}
                  modifiers={[
                    systemFont({ size: CARD_SYMBOL_SIZE, weight: 'medium' }),
                    foregroundStyle(symbol.color),
                  ]}>
                  {symbol.text}
                </Text>
              );
            }
            return (
              <Text
                key={index}
                modifiers={[foregroundStyle(segment.emphasis ? CARD_FG : CARD_FG_MUTED)]}>
                {segment.text}
              </Text>
            );
          })}
    </Text>
  );
}
