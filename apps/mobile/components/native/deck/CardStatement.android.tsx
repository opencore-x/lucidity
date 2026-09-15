import { StyleSheet, Text } from 'react-native';
import { FONTS } from '@/lib/fonts';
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

export function CardStatement({ children }: { children: string | StyledCardStatement }) {
  return (
    <Text
      style={styles.statement}
      accessibilityLabel={typeof children === 'string' ? children : children.text}
      numberOfLines={CARD_TEXT_LINES}
      adjustsFontSizeToFit
      minimumFontScale={CARD_TEXT_MIN_SCALE}>
      {typeof children === 'string'
        ? children
        : children.segments.map((segment, index) => {
            if ('symbol' in segment) {
              const symbol = CARD_SYMBOLS[segment.symbol];
              return (
                <Text key={index} style={[styles.symbol, { color: symbol.color }]}>
                  {symbol.text}
                </Text>
              );
            }
            return (
              <Text key={index} style={{ color: segment.emphasis ? CARD_FG : CARD_FG_MUTED }}>
                {segment.text}
              </Text>
            );
          })}
    </Text>
  );
}

const styles = StyleSheet.create({
  symbol: { fontFamily: 'sans-serif', fontSize: CARD_SYMBOL_SIZE, letterSpacing: 0 },
  statement: {
    flex: 1,
    alignSelf: 'stretch',
    color: CARD_FG,
    fontFamily: FONTS.bold,
    fontSize: CARD_TEXT_SIZE,
    lineHeight: 39,
    letterSpacing: -0.8,
  },
});
