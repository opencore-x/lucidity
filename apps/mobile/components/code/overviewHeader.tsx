import type { NativeStackNavigationOptions } from 'expo-router/build/react-navigation/native-stack';
import { Host, Button, Image } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, contentShape, frame, glassEffect, shapes } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';

function OverviewButton({ onPress }: { onPress: () => void }) {
  const { colorScheme } = useColorScheme();
  return <Host matchContents colorScheme={colorScheme}>
    <Button onPress={onPress} modifiers={[
      buttonStyle('plain'),
      frame({ width: 44, height: 44 }),
      glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
      accessibilityLabel('Conversation overview'),
    ]}>
      <Image systemName="info" size={17} modifiers={[
        frame({ width: 44, height: 44 }), contentShape(shapes.circle()),
      ]} />
    </Button>
  </Host>;
}

export function getOverviewHeaderOptions(
  onPress?: () => void,
): Pick<NativeStackNavigationOptions, 'unstable_headerRightItems'> {
  return {
    // Own the circle so the symbol can be smaller without reducing the tap area.
    // Hide UIKit's extra glass, which pads a custom view into an oval.
    unstable_headerRightItems: () => onPress ? [{
      type: 'custom',
      hidesSharedBackground: true,
      element: <OverviewButton onPress={onPress} />,
    }] : [],
  };
}
