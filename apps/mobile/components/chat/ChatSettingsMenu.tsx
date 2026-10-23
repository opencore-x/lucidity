import { Text, View, useWindowDimensions } from 'react-native';
import { Host, Menu, Button, RNHostView } from '@expo/ui/swift-ui';
import { accessibilityLabel } from '@/lib/ui/modifiers';
import { ChevronDown } from 'lucide-react-native';
import { COLORS } from '@/lib/theme';
import type { ChatSettingsMenuProps } from './chatSettingsTypes';

export function ChatSettingsMenu({ label, scheme, onProfile, onPrivacy }: ChatSettingsMenuProps) {
  // Remeasure the native title when Dynamic Type changes its text width.
  const { fontScale } = useWindowDimensions();
  return (
    <Host key={fontScale} matchContents colorScheme={scheme} ignoreSafeArea="all">
      <Menu modifiers={[accessibilityLabel(`${label}, chat settings`)]} label={
        <RNHostView matchContents>
          <View style={{ minHeight: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text numberOfLines={1} style={{ color: COLORS[scheme].foreground, fontSize: 17, fontWeight: '600', flexShrink: 1 }}>{label}</Text>
            <ChevronDown size={12} color={COLORS[scheme].mutedForeground} />
          </View>
        </RNHostView>
      }>
        {onProfile && <Button label="View profile" systemImage="person.crop.circle" onPress={onProfile} />}
        <Button label="Privacy settings" systemImage="hand.raised" onPress={onPrivacy} />
      </Menu>
    </Host>
  );
}
