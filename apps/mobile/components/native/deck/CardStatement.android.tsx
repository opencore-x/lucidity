import { StyleSheet, Text } from 'react-native';
import { FONTS } from '@/lib/fonts';
import { CARD_FG, CARD_TEXT_SIZE, CARD_TEXT_LINES, CARD_TEXT_MIN_SCALE } from './cardTokens';

export function CardStatement({ children }: { children: string }) {
  return (
    <Text
      style={styles.statement}
      numberOfLines={CARD_TEXT_LINES}
      adjustsFontSizeToFit
      minimumFontScale={CARD_TEXT_MIN_SCALE}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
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
