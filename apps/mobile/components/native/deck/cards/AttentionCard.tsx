import { Text, Spacer } from '@expo/ui/swift-ui';
import { font, foregroundStyle, frame, lineSpacing } from '@/lib/ui/modifiers';
import { CardShell, CARD_FG } from '../CardShell';
import { useAttention } from '@/hooks/useAttention';

/**
 * The attention board — the reason the Deck exists (#320).
 *
 * Lucid writes this: a short piece of prose about what matters right now, set large enough to
 * read at a glance on unlock. Sentences, not a dashboard of counters — the whole point is that
 * it reads like something a person wrote, so the styling stays deliberately plain.
 *
 * Content arrives from the daemon over the room socket and is cached on device, so a cold open
 * paints the last-known board immediately instead of a spinner.
 */
export function AttentionCard() {
  const { board, writtenAt } = useAttention();
  if (!board) return null; // unreachable via the Deck — see useAttentionAvailable

  return (
    <CardShell icon="sparkles" eyebrow="Attention" trailing={writtenAt ?? undefined}>
      <Text
        modifiers={[
          font({ size: 25, weight: 'medium' }),
          foregroundStyle(CARD_FG),
          lineSpacing(5),
          frame({ maxWidth: Infinity, alignment: 'leading' }),
        ]}>
        {board}
      </Text>
      <Spacer />
    </CardShell>
  );
}

/**
 * An empty board isn't worth a page. Rather than showing "nothing here yet" — which spends a
 * swipe telling you nothing — the attention card drops out of the Deck entirely until Lucid has
 * actually written something, and the remaining cards take the space.
 */
export function useAttentionAvailable(): boolean {
  return useAttention().board !== null;
}
