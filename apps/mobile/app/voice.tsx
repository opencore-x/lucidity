import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import { Host, List } from '@expo/ui/swift-ui';
import { padding, listStyle, scrollDismissesKeyboard } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { VoiceSettingsSection } from '@/components/native/VoiceSettingsSection';

/**
 * Voice — both directions of Lucid's voice in one screen: "Talk to Lucid" (mic +
 * on-device recognition) and "Lucid's voice" (the Kokoro reply voice, its voice
 * picker and speaking speed). Drill-in from Settings → Voice (#nav-first).
 */
export default function VoiceScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const { width: windowWidth } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  const gutter = largeScreen ? Math.max(0, (windowWidth - READABLE_CONTENT_WIDTH) / 2) : 0;

  return (
    <Host style={{ flex: 1 }} colorScheme={scheme}>
      <List
        modifiers={[
          listStyle('insetGrouped'),
          scrollDismissesKeyboard('interactively'),
          padding({ horizontal: gutter }),
        ]}>
        <VoiceSettingsSection accent={accent} />
      </List>
    </Host>
  );
}
