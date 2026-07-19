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
  if (!notice) return null; // unreachable via the Deck — see useNoticeAvailable

  return (
    <CardShell icon="sparkles" eyebrow="Notice" trailing={writtenAt ?? undefined}>
      <Text
        modifiers={[
          font({ size: 25, weight: 'medium' }),
          foregroundStyle(CARD_FG),
          lineSpacing(5),
          frame({ maxWidth: Infinity, alignment: 'leading' }),
        ]}>
        {notice}
      </Text>
      <Spacer />
    </CardShell>
  );
}

/**
 * An empty board isn't worth a page. Rather than showing "nothing here yet" — which spends a
 * swipe telling you nothing, and makes the app look broken while the daemon side is unbuilt —
 * the notice card drops out of the Deck entirely until Lucid has actually written something,
 * and the remaining cards take the space.
 */
export function useNoticeAvailable(): boolean {
  return useNotice().notice !== null;
}
