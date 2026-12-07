import { queuesFor } from '@/hooks/useOutbox';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerStore } from '@/stores/computerStore';

/**
 * The checks the composer makes before Send, for a message that does not come from its field.
 * Takes control from another device if needed. Returns why the message cannot go, or nothing.
 * A message that will wait in the offline queue counts as able to go.
 */
export async function readyToSend(feature: 'ask' | 'code', provider?: 'claude' | 'codex'): Promise<string | undefined> {
  const client = getSharedRoomClient();
  if (!client) return 'Your computer is not connected yet. Try again in a moment.';
  let available = client.availability(feature, provider);
  if (available.state === 'other_device' || client.snapshot().yielded) {
    try {
      await client.useHereForSend(new AbortController().signal);
    } catch (error) {
      return error instanceof Error ? error.message : 'Could not take control. Try again.';
    }
    available = client.availability(feature, provider);
  }
  if (available.canSend || (useComputerStore.getState().presence?.computer && queuesFor(available))) return;
  return `${available.title}. ${available.detail}`;
}
