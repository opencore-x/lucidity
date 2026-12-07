import { nextUndecided, pendingChanges, withDecisions, type DecisionSet, type DecisionState } from '@lucidity/shared';
import type { Message } from './protocol.js';

export type DeckScreen = 'card' | 'detail' | 'list' | 'review';

/** Where the person is in one set. Marks live in the store; this is only the view. */
export interface Deck {
  setId: string;
  groupId: string;
  index: number;
  screen: DeckScreen;
  hidden: boolean;
  /** Set by a deliberate open, so a restored or reloaded card never takes focus. */
  focus?: boolean;
}

export const conversationDecisions = (messages: Message[]) =>
  messages.reduce<DecisionSet[]>((sets, message) => (message.decisions ?? []).reduce(withDecisions, sets), []);

export const deckGroup = (set: DecisionSet, deck: Deck) => set.groups.find(group => group.id === deck.groupId) ?? set.groups[0]!;

export function deckItem(set: DecisionSet, deck: Deck) {
  const items = deckGroup(set, deck).items;
  return items[Math.min(deck.index, items.length - 1)]!;
}

export const hasUndecided = (set: DecisionSet, state: DecisionState) =>
  set.groups.some(group => nextUndecided(group, state) !== undefined);

export function openDeck(set: DecisionSet, state: DecisionState, groupId?: string): Deck {
  const group = groupId ? set.groups.find(candidate => candidate.id === groupId)
    : set.groups.find(candidate => nextUndecided(candidate, state) !== undefined);
  if (!group) return { setId: set.id, groupId: set.groups[0]!.id, index: 0, screen: 'review', hidden: false };
  return { setId: set.id, groupId: group.id, index: nextUndecided(group, state) ?? 0, screen: 'card', hidden: false };
}

/** After a mark: the next undecided item here, then in later groups, then the review. */
export function advanceDeck(set: DecisionSet, state: DecisionState, deck: Deck): Deck {
  const start = Math.max(0, set.groups.findIndex(group => group.id === deck.groupId));
  for (let offset = 0; offset < set.groups.length; offset++) {
    const group = set.groups[(start + offset) % set.groups.length]!;
    const index = nextUndecided(group, state, offset ? 0 : deck.index + 1);
    if (index !== undefined) return { ...deck, groupId: group.id, index, screen: 'card' };
  }
  return { ...deck, screen: 'review' };
}

export function deckForKey(set: DecisionSet, deck: Deck, key: string): Deck {
  const [groupId, itemId] = key.split('/');
  const index = set.groups.find(group => group.id === groupId)?.items.findIndex(item => item.id === itemId) ?? -1;
  return index < 0 ? deck : { ...deck, groupId: groupId!, index, screen: 'card', hidden: false };
}

export function decisionAction(set: DecisionSet, state: DecisionState): 'Review' | 'Resume' | 'Done' {
  if (!Object.keys(state.marks).length) return 'Review';
  return hasUndecided(set, state) || pendingChanges(set, state).length ? 'Resume' : 'Done';
}

export function shortTitle(title: string): string {
  const reference = /^(#\d+|[A-Z][A-Z0-9]*-\d+)(?=[\s:]|$)/.exec(title)?.[1];
  if (reference) return reference;
  const characters = [...title];
  return characters.length <= 36 ? title : `${characters.slice(0, 36).join('').trimEnd()}…`;
}

export const askPlaceholder = (title: string) => `Ask about ${shortTitle(title).replace(/…$/, '')}…`;

/** Tell the agent which card a typed question is about. Commands and reports go as written. */
export function aboutDecision(title: string, text: string): string {
  if (!text.trim() || /^\s*[!/]/.test(text) || /^(About|Decisions for) “/.test(text)) return text;
  return `About “${title}”:\n${text}`;
}
