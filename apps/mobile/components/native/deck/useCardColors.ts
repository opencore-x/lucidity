import { useColorScheme } from '@/hooks/useColorScheme';
import { CARD_COLORS } from './cardTokens';

/** Follow the in-app appearance, including shortcut rows embedded in a SwiftUI List. */
export function useCardColors() {
  const { colorScheme } = useColorScheme();
  return CARD_COLORS[colorScheme];
}
