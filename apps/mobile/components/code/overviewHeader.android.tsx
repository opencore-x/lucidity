import { Pressable } from 'react-native';
import type { NativeStackNavigationOptions } from 'expo-router/build/react-navigation/native-stack';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useThemeColors } from '@/hooks/useColorScheme';

function OverviewButton({ onPress }: { onPress: () => void }) {
  const colors = useThemeColors();
  return <Pressable accessibilityRole="button" accessibilityLabel="Conversation overview" onPress={onPress}
    android_ripple={{ color: colors.border, borderless: true }}
    style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
    <SfIcon name="info.circle" size={18} color={colors.foreground} />
  </Pressable>;
}

export function getOverviewHeaderOptions(
  onPress?: () => void,
): Pick<NativeStackNavigationOptions, 'headerRight'> {
  return { headerRight: () => onPress ? <OverviewButton onPress={onPress} /> : null };
}
