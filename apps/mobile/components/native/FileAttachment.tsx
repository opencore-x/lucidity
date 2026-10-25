import { Button, VStack, Image, Text } from '@expo/ui/swift-ui';
import { frame, font, lineLimit, buttonStyle, accessibilityLabel } from '@/lib/ui/modifiers';
import { openAttachment } from '@/lib/openAttachment';
import type { AttachmentEcho } from '@/lib/videoTypes';

export function FileAttachment({ attachment, size }: { attachment: AttachmentEcho; size: number }) {
  return (
    <Button
      onPress={() => void openAttachment(attachment)}
      modifiers={[
        buttonStyle('plain'),
        accessibilityLabel(`Open ${attachment.file?.name ?? 'file'}`),
      ]}>
      <VStack spacing={4} modifiers={[frame({ width: size, height: size })]}>
        <Image systemName="doc.text" size={24} />
        <Text modifiers={[font({ size: 11 }), lineLimit(2)]}>
          {attachment.file?.name ?? 'File'}
        </Text>
      </VStack>
    </Button>
  );
}
