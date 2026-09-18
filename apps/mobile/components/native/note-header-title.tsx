import { Text, useWindowDimensions } from 'react-native';
import { useThemeColors } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';

/** Like Code's titleView: compact, inert and bounded by the navigation actions. */
export function NoteHeaderTitle({ path }: { path: string }) {
  const colors = useThemeColors();
  const { width } = useWindowDimensions();
  const title = (path.split('/').pop() || 'Untitled').replace(/\.md$/i, '');
  return (
    <Text
      testID="note-header-title"
      numberOfLines={1}
      ellipsizeMode="tail"
      accessibilityRole="header"
      style={{
        maxWidth: Math.max(120, width - 152),
        color: colors.foreground,
        fontFamily: FONTS.semibold,
        fontSize: 17,
      }}>
      {title}
    </Text>
  );
}
