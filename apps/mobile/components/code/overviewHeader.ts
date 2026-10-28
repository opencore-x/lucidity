import type { NativeStackNavigationOptions } from 'expo-router/build/react-navigation/native-stack';

export function getOverviewHeaderOptions(
  onPress?: () => void,
): Pick<NativeStackNavigationOptions, 'unstable_headerRightItems'> {
  return {
    // A native symbol item lets UIKit size both the glass and its touch target.
    // A square custom view receives extra horizontal padding and becomes an oval.
    unstable_headerRightItems: () => onPress ? [{
      type: 'button',
      label: 'Conversation overview',
      accessibilityLabel: 'Conversation overview',
      icon: { type: 'sfSymbol', name: 'info' },
      onPress,
    }] : [],
  };
}
