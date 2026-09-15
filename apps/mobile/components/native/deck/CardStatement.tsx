import { Text } from '@expo/ui/swift-ui';
import {
  font,
  foregroundStyle,
  frame,
  kerning,
  lineLimit,
  minimumScaleFactor,
} from '@/lib/ui/modifiers';
import { CARD_FG, CARD_TEXT_SIZE, CARD_TEXT_LINES, CARD_TEXT_MIN_SCALE } from './cardTokens';

/** Large, readable prose with a bounded height so the action always has room. */
export function CardStatement({ children }: { children: string }) {
  return (
    <Text
      modifiers={[
        font({ size: CARD_TEXT_SIZE, weight: 'bold' }),
        foregroundStyle(CARD_FG),
        kerning(-0.8),
        lineLimit(CARD_TEXT_LINES),
        minimumScaleFactor(CARD_TEXT_MIN_SCALE),
        frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
      ]}>
      {children}
    </Text>
  );
}
