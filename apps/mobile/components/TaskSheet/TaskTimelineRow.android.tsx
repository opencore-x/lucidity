import type { ReactNode } from 'react';
import { Box, Column } from '@expo/ui/jetpack-compose';
import { background, border, clip, fillMaxHeight, fillMaxWidth, matchParentSize, padding, Shapes, size, width } from '@expo/ui/jetpack-compose/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';

export function TaskTimelineRow({ last, comment, children }: { last: boolean; comment: boolean; children: ReactNode }) {
  const { colorScheme } = useColorScheme();
  const colors = SURFACES[colorScheme];
  return <Box modifiers={[fillMaxWidth()]}>
    <Box modifiers={[matchParentSize(), padding(2, 20, 0, 0)]}>
      <Column modifiers={[fillMaxHeight()]} verticalArrangement={{ spacedBy: 6 }}>
        <Box modifiers={[size(8, 8), clip(Shapes.Circle), border(1, colors.muted), background(comment ? colors.muted : 'transparent')]} />
        {!last ? <Box modifiers={[padding(3.5, 0, 0, 0)]}>
          <Box modifiers={[width(1), fillMaxHeight(), background(colors.outline)]} />
        </Box> : null}
      </Column>
    </Box>
    <Column modifiers={[fillMaxWidth(), padding(26, 0, 0, 18)]}>
      {children}
    </Column>
  </Box>;
}
