import type { ReactNode } from 'react';
import { Host } from '@expo/ui/swift-ui';

export function DeckTile({
  width,
  height,
  scheme,
  children,
}: {
  width: number;
  height: number;
  scheme: 'light' | 'dark';
  children: ReactNode;
}) {
  return (
    <Host style={{ width, height }} colorScheme={scheme} ignoreSafeArea="all">
      {children}
    </Host>
  );
}
