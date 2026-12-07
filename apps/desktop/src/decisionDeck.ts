import { answeredCount, decisionEntries, nextOpenEntry, withDecisions, type DecisionSet, type DecisionState } from '@lucidity/shared';
import type { Message } from './protocol.js';

/** Where the person is in one set. Answers live in the store; this is only the view. */
export interface Deck {
  setId: string;
  /** Position in the one numbered run of every group's items. */
  index: number;
  screen: 'question' | 'detail' | 'answers';
  /** A message was sent, so the card is folded to one button until they go back. */
  tucked?: boolean;
  /** They are typing about this question, so it is quoted above the composer. */
  typing?: boolean;
  /** Set by a deliberate open, so a restored card never takes focus. */
  focus?: boolean;
}

export const conversationDecisions = (messages: Message[]) =>
  messages.reduce<DecisionSet[]>((sets, message) => (message.decisions ?? []).reduce(withDecisions, sets), []);

export function deckEntry(set: DecisionSet, deck: Deck) {
  const entries = decisionEntries(set);
  return entries[Math.min(deck.index, entries.length - 1)]!;
}

export function openDeck(set: DecisionSet, state: DecisionState, sent: boolean): Deck {
  const next = sent ? undefined : nextOpenEntry(decisionEntries(set), state);
  return { setId: set.id, index: next ?? 0, screen: next === undefined ? 'answers' : 'question' };
}

/** After a choice: the next unanswered question, or the answers once none are left. */
export function advanceDeck(set: DecisionSet, state: DecisionState, deck: Deck): Deck {
  const next = nextOpenEntry(decisionEntries(set), state, deck.index + 1);
  return next === undefined ? { ...deck, screen: 'answers' } : { ...deck, index: next, screen: 'question' };
}

export function decisionAction(set: DecisionSet, state: DecisionState, sent: boolean): 'Answer' | 'Continue' | 'See answers' {
  if (sent) return 'See answers';
  return answeredCount(set, state) ? 'Continue' : 'Answer';
}

const tasks = (count: number) => `${count} ${count === 1 ? 'task' : 'tasks'}`;

/** The reply block's second line, and its button for putting closed tasks back. */
export function decisionStatus(sent: boolean, closed: number) {
  return {
    line: sent ? closed ? `Answers sent. ${tasks(closed)} closed.` : 'Answers sent.'
      : closed ? `${tasks(closed)} closed. Your answers are not sent yet.` : 'Nothing changes until you send your answers.',
    reopen: closed ? `Reopen ${tasks(closed)}` : undefined,
  };
}

/** A command goes as written, so it is never shown as being about a question. */
export const asksAboutQuestion = (draft: string) => !!draft.trim() && !/^\s*[!/]/.test(draft);
