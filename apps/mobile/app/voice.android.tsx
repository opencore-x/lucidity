import * as React from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '@/hooks/useColorScheme';
import { READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import { VoiceSettingsSection } from '@/components/native/VoiceSettingsSection';

export default function VoiceScreen() {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{
        width: '100%',
        maxWidth: READABLE_CONTENT_WIDTH,
        alignSelf: 'center',
        paddingBottom: insets.bottom + 24,
      }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled">
      <VoiceSettingsSection accent={colors.foreground} />
    </ScrollView>
  );
}
