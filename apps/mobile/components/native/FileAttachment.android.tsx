import { Pressable, Text } from 'react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { openAttachment } from '@/lib/openAttachment';
import type { AttachmentEcho } from '@/lib/videoTypes';

export function FileAttachment({ attachment, size }: { attachment: AttachmentEcho; size: number }) {
  const { colorScheme } = useColorScheme();
  const color = COLORS[colorScheme].foreground;
  return (
    <Pressable
      onPress={() => void openAttachment(attachment)}
      accessibilityRole="button"
      accessibilityLabel={`Open ${attachment.file?.name ?? 'file'}`}
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
      <SfIcon name="doc.text" size={24} color={color} />
      <Text numberOfLines={2} style={{ color, fontSize: 11 }}>
        {attachment.file?.name ?? 'File'}
      </Text>
    </Pressable>
  );
}
