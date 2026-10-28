import { Host, Button, Image } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, contentShape, frame, shapes } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';

export function OverviewButton({ onPress }: { onPress: () => void }) {
  const { colorScheme } = useColorScheme();
  return <Host matchContents colorScheme={colorScheme}>
    <Button onPress={onPress} modifiers={[buttonStyle('plain'), frame({ width: 44, height: 44 }), accessibilityLabel('Conversation overview')]}>
      <Image systemName="text.alignleft" size={19} modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]} />
    </Button>
  </Host>;
}
