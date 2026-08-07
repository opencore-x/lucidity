import * as React from 'react';
import { VStack, Text as UIText } from '@expo/ui/swift-ui';
import { frame, padding, font, foregroundStyle } from '@/lib/ui/modifiers';

const ERROR_RED = '#FF453A';
const MUTED_GRAY = '#8E8E93';

/**
 * What a failed fetch looks like.
 *
 * Exists because `data ?? []` turns a dropped connection into "you have
 * nothing" — and on Today that renders as "🎉 All caught up", which tells
 * someone their work is done when the truth is the server never answered. Chat,
 * Journal and Review each hand-rolled this block; the task screens didn't, which
 * is precisely where it does the most damage.
 *
 * Shows the server's own sentence when there is one. The API answers
 * `{ error, code }` and apiClient surfaces that as the Error message, so this is
 * usually something a person can act on rather than a status code.
 */
export function LoadFailed({ what, error }: { what: string; error: unknown }) {
  return (
    <VStack
      spacing={6}
      modifiers={[
        frame({ maxWidth: Infinity, alignment: 'center' }),
        padding({ vertical: 32 }),
      ]}>
      <UIText modifiers={[foregroundStyle(ERROR_RED), font({ size: 14 })]}>
        {`Couldn’t load ${what}`}
      </UIText>
      <UIText
        modifiers={[
          foregroundStyle(MUTED_GRAY),
          font({ size: 12 }),
          frame({ maxWidth: Infinity, alignment: 'center' }),
        ]}>
        {error instanceof Error ? error.message : 'Pull down to try again.'}
      </UIText>
    </VStack>
  );
}
