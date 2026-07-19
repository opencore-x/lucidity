import * as React from 'react';
import { VStack, Text, Spacer } from '@expo/ui/swift-ui';
import { font, foregroundStyle, frame, lineSpacing } from '@/lib/ui/modifiers';
import { CardShell, CARD_FG, CARD_FG_MUTED } from '../CardShell';
import { useNotice } from '@/hooks/useNotice';

/**
 * The notice board — the reason the Deck exists (#320).
 *
 * Lucid writes this: a short piece of prose about what matters right now, set large enough to
 * read at a glance on unlock. Sentences, not a dashboard of counters — the whole point is that
 * it reads like something a person wrote, so the styling stays deliberately plain.
 *
 * Content arrives from the daemon over the room socket and is cached on device, so a cold open
 * paints the last-known notice immediately instead of a spinner. Until the daemon side ships
 * (step 2 of #320) `useNotice` has no writer and this renders its empty state, which is the
 * honest thing to show: an empty board, not invented advice.
 */
export function NoticeCard() {
  const { notice, writtenAt } = useNotice();

  return (
    <CardShell icon="sparkles" eyebrow="Notice" trailing={writtenAt ?? undefined}>
      {notice ? (
        <Text
          modifiers={[
            font({ size: 25, weight: 'medium' }),
            foregroundStyle(CARD_FG),
            lineSpacing(5),
            frame({ maxWidth: Infinity, alignment: 'leading' }),
          ]}>
          {notice}
        </Text>
      ) : (
        <VStack alignment="leading" spacing={6} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
          <Text modifiers={[font({ size: 19, weight: 'medium' }), foregroundStyle(CARD_FG_MUTED)]}>
            Nothing on the board yet.
          </Text>
          <Text modifiers={[font({ size: 14 }), foregroundStyle(CARD_FG_MUTED)]}>
            Lucid will write here when it has something worth your attention.
          </Text>
        </VStack>
      )}
      <Spacer />
    </CardShell>
  );
}
