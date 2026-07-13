import { View, type ViewProps } from 'react-native';
import { READABLE_CONTENT_WIDTH, useIsLargeScreen } from '@/lib/responsive';

/**
 * Centers and caps its children to a readable measure on a wide canvas; a plain full-width
 * passthrough on a phone (or a narrow iPad tile). For the plain-React-Native screens — the note
 * editor especially, where the monospaced editor and rendered markdown otherwise run edge to edge.
 *
 * `@expo/ui` (SwiftUI) screens can't nest RN views inside their `<Host>` tree, so they cap width
 * with `frame({ maxWidth: READABLE_CONTENT_WIDTH })` on a centered full-width parent instead of
 * using this. (M9 #299)
 */
export function ReadableColumn({ style, ...props }: ViewProps) {
  const large = useIsLargeScreen();
  return (
    <View
      {...props}
      style={[
        { width: '100%' },
        large && { maxWidth: READABLE_CONTENT_WIDTH, alignSelf: 'center' },
        style,
      ]}
    />
  );
}
