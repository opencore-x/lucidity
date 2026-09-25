import { Button, HStack, Image, ProgressView, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityIdentifier,
  accessibilityLabel,
  buttonStyle,
  contentShape,
  font,
  frame,
  glassEffect,
  lineLimit,
  padding,
  shapes,
} from '@/lib/ui/modifiers';
import type { ProjectCaptureNoticeProps } from '@/lib/project-capture-status';

/** Only interrupted/offline creation needs a notice; normal creation stays in its input. */
export function ProjectCaptureStatus({
  message,
  spinning,
  onPress,
  onRemove,
  bottomInset,
}: ProjectCaptureNoticeProps) {
  return (
    <VStack modifiers={[padding({ horizontal: 8, bottom: 6 + bottomInset })]}>
      <HStack
        spacing={0}
        modifiers={[
          frame({ maxWidth: Infinity }),
          padding({ horizontal: 12, vertical: 6 }),
          glassEffect({
            glass: { variant: 'regular' },
            shape: 'roundedRectangle',
            cornerRadius: 22,
          }),
        ]}>
        <Button
          onPress={onPress}
          modifiers={[buttonStyle('plain'), accessibilityIdentifier('project-capture-notice')]}>
          <HStack
            spacing={8}
            modifiers={[
              frame({ maxWidth: Infinity, minHeight: 44 }),
              contentShape(shapes.rectangle()),
            ]}>
            {spinning ? (
              <ProgressView />
            ) : (
              <Image systemName="info.circle" size={16} color="#8E8E93" />
            )}
            <Text
              modifiers={[
                font({ size: 14 }),
                lineLimit(2),
                frame({ maxWidth: Infinity, alignment: 'leading' }),
              ]}>
              {message}
            </Text>
            <Image systemName="chevron.right" size={12} color="#8E8E93" />
          </HStack>
        </Button>
        {onRemove ? (
          <Button
            onPress={onRemove}
            modifiers={[buttonStyle('plain'), accessibilityLabel('Discard project draft')]}>
            <Image
              systemName="xmark"
              size={14}
              color="#8E8E93"
              modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]}
            />
          </Button>
        ) : null}
      </HStack>
    </VStack>
  );
}
