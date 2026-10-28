import type { AskMessage } from './useLucidAsk';
import { isQueuedTurn } from '../lib/chat-transcript';

export function useVisibleQueue(messages: AskMessage[]): AskMessage[] {
  return messages.filter(isQueuedTurn);
}
