import * as React from 'react';
import { Stack } from 'expo-router';
import { Host, List } from '@expo/ui/swift-ui';
import {
  listSectionMargins,
  listStyle,
  padding,
  scrollDismissesKeyboard,
} from '@/lib/ui/modifiers';
import { LARGE_TITLE_CONTENT_GAP } from '@/lib/headerConfig';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import { useNativePalette } from '@/components/automations/nativeRows';

/** Goes on the FIRST `Section` of a `ListScreen`: the air between the large title and its card. */
export const underTitle = () =>
  listSectionMargins({ length: LARGE_TITLE_CONTENT_GAP, edges: 'top' });

/**
 * The frame every grouped-list screen shares, so a screen supplies only its sections.
 *
 * It exists because the pieces are easy to get individually right and collectively wrong. The
 * `Host` has to be the screen's root for the native large title to collapse, the small title
 * that fades in is ours to drive, and the gap under the title belongs on the first section
 * (`underTitle`) and never as padding on the list, which resizes the list and leaves a band of
 * bare screen behind the title. Register the route in `app/_layout.tsx` with
 * `LARGE_TITLE_SCREEN_OPTIONS` as well, or none of this has a large title to work with.
 */
export function ListScreen({ title, children, headerRight }: { title: string; children: React.ReactNode; headerRight?: () => React.ReactNode }) {
  const palette = useNativePalette();
  const { scrollModifier, headerTitle } = useCollapsingTitle(title);
  return (
    <>
      <Stack.Screen options={{ title, headerTitle, ...(headerRight ? { headerRight } : {}) }} />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List
          modifiers={[
            ...(scrollModifier ? [scrollModifier] : []),
            listStyle('insetGrouped'),
            scrollDismissesKeyboard('interactively'),
            padding({ horizontal: palette.gutter }),
          ]}
        >
          {children}
        </List>
      </Host>
    </>
  );
}
