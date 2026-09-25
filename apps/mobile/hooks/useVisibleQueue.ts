import { useEffect, useState } from 'react';
import type { AskMessage } from './useLucidAsk';
import { isActiveTurn, isPendingTurn } from '../lib/chat-transcript';

/** The daemon briefly acknowledges even an idle submission as queued before starting it.
 * Avoid mounting a queue card for that handoff. Follow-ups behind active work appear
 * immediately; a genuine wait without a visible active turn appears after a short grace. */
export function useVisibleQueue(messages: AskMessage[]): AskMessage[] {
  const pending = messages.filter(isPendingTurn);
  const pendingKey = JSON.stringify(pending.map((message) => message.id));
  const hasActive = messages.some(isActiveTurn);
  const [visibleIds, setVisibleIds] = useState<string[]>([]);

  useEffect(() => {
    const ids: string[] = JSON.parse(pendingKey);
    if (hasActive || ids.length === 0) {
      setVisibleIds(ids);
      return;
    }
    // Depend on identities, not receipt/stream updates, so those cannot restart the grace.
    const timer = setTimeout(() => setVisibleIds(ids), 300);
    return () => clearTimeout(timer);
  }, [pendingKey, hasActive]);

  return pending.filter((message) => hasActive || visibleIds.includes(message.id));
}
