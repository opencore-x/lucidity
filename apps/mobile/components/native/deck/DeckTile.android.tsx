import type { ReactNode } from 'react';
import { View } from 'react-native';

export function DeckTile({
  width,
  height,
  children,
}: {
  width: number;
  height: number;
  scheme: 'light' | 'dark';
  children: ReactNode;
}) {
  return <View style={{ width, height }}>{children}</View>;
}
