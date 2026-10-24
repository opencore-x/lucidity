import { Text, View } from 'react-native';
import { MenuView } from '@expo/ui/community/menu';
import { ChevronDown } from 'lucide-react-native';
import { COLORS } from '@/lib/theme';
import type { ChatSettingsMenuProps } from './chatSettingsTypes';

export function ChatSettingsMenu({
  label,
  scheme,
  onProfile,
  onPrivacy,
}: ChatSettingsMenuProps) {
  return (
    <MenuView
      actions={[
        ...(onProfile ? [{ id: 'profile', title: 'View profile' }] : []),
        { id: 'privacy', title: 'Privacy settings' },
      ]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === 'profile') onProfile?.();
        if (nativeEvent.event === 'privacy') onPrivacy();
      }}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${label}, chat settings`}
        accessibilityHint="Opens profile and privacy settings"
        style={{
          minHeight: 48,
          paddingHorizontal: 12,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            color: COLORS[scheme].foreground,
            fontSize: 17,
            fontWeight: '600',
            flexShrink: 1,
          }}
        >
          {label}
        </Text>
        <ChevronDown size={12} color={COLORS[scheme].mutedForeground} />
      </View>
    </MenuView>
  );
}
