import type { PropsWithChildren } from 'react';
import { VStack } from '@expo/ui/swift-ui';
import {
  accessibilityElement,
  accessibilityIdentifier,
  frame,
  glassEffect,
  padding,
} from '@/lib/ui/modifiers';

/** A separate floating surface for composer hints and notices, matching the toast's glass. */
export function ComposerPanel({ children, testID }: PropsWithChildren<{ testID: string }>) {
  return (
    <VStack
      alignment="leading"
      spacing={8}
      modifiers={[
        frame({ maxWidth: Infinity, alignment: 'leading' }),
        padding({ horizontal: 16, vertical: 12 }),
        glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 22 }),
        accessibilityElement('contain'),
        accessibilityIdentifier(testID),
      ]}>
      {children}
    </VStack>
  );
}
