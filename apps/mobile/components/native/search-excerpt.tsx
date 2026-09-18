import { Text } from 'react-native';
import { findLiteralRange } from '@lucidity/shared';
import { useThemeColors } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';

export function SearchExcerpt({ text, query }: { text: string; query: string }) {
  const colors = useThemeColors();
  const range = findLiteralRange(text, query);
  return (
    <Text
      numberOfLines={3}
      style={{
        color: colors.mutedForeground,
        fontFamily: FONTS.regular,
        fontSize: 13,
        lineHeight: 19,
      }}>
      {range ? (
        <>
          {text.slice(0, range.start)}
          <Text
            style={{
              color: colors.foreground,
              fontFamily: FONTS.semibold,
              backgroundColor: colors.border,
            }}>
            {text.slice(range.start, range.end)}
          </Text>
          {text.slice(range.end)}
        </>
      ) : (
        text
      )}
    </Text>
  );
}
