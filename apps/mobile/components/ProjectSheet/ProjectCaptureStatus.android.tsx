import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';
import { COLORS } from '@/lib/theme';
import type { ProjectCaptureNoticeProps } from '@/lib/project-capture-status';

export function ProjectCaptureStatus({
  message,
  spinning,
  onPress,
  onRemove,
  bottomInset,
}: ProjectCaptureNoticeProps) {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  return (
    <View
      style={{
        marginHorizontal: 8,
        marginBottom: 6 + bottomInset,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 22,
        backgroundColor: SURFACES[scheme].cardRaised,
        elevation: 6,
        flexDirection: 'row',
        alignItems: 'center',
      }}>
      <Pressable
        onPress={onPress}
        testID="project-capture-notice"
        accessibilityRole="button"
        style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {spinning ? <ActivityIndicator /> : <SfIcon name="info.circle" size={16} color="#8E8E93" />}
        <Text numberOfLines={2} style={{ flex: 1, fontSize: 14, color: COLORS[scheme].foreground }}>
          {message}
        </Text>
        <SfIcon name="chevron.right" size={12} color="#8E8E93" />
      </Pressable>
      {onRemove ? (
        <Pressable
          onPress={onRemove}
          accessibilityRole="button"
          accessibilityLabel="Discard project draft"
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <SfIcon name="xmark" size={14} color="#8E8E93" />
        </Pressable>
      ) : null}
    </View>
  );
}
