import { isContinuationNotice } from '@lucidity/shared';
import type { AskMessage } from './useLucidAsk';
import { isQueuedTurn } from '../lib/chat-transcript';

/** Notices that hand an agent its replies stay hidden unless something is holding them. */
export function useVisibleQueue(messages: AskMessage[]): AskMessage[] {
  return messages.filter(message => isQueuedTurn(message) && (!!message.blockedBy || !!message.paused || !isContinuationNotice(message.agentHandoff)));
}
