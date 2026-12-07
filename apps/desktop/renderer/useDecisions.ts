import { useEffect, useMemo, useState } from 'react';
import { DecisionStore } from '../src/decisionStore';
import { conversationDecisions, deckItem, openDeck, type Deck } from '../src/decisionDeck';
import type { Message } from '../src/protocol';
import { api } from './api';

/** The account's marks, and which card each conversation has open. */
export function useDecisions(accountId: string, workspaceId: string | undefined, messages: Message[] | undefined) {
  const [store] = useState(() => new DecisionStore(accountId, api, localStorage));
  useEffect(() => { store.start(); return () => store.dispose(); }, [store]);
  const [decks, setDecks] = useState<Record<string, Deck | undefined>>({});
  const sets = useMemo(() => conversationDecisions(messages ?? []), [messages]);
  const saved = workspaceId ? decks[workspaceId] : undefined;
  const set = saved && sets.find(candidate => candidate.id === saved.setId);
  const deck = set ? saved : undefined;
  const asking = set && deck && !deck.hidden && (deck.screen === 'card' || deck.screen === 'detail') ? deckItem(set, deck) : undefined;
  const change = (next: Deck) => { if (workspaceId) setDecks(current => ({ ...current, [workspaceId]: next })); };
  return {
    store, set, deck, asking, change,
    open(setId: string, groupId?: string) {
      const target = sets.find(candidate => candidate.id === setId);
      if (target) change({ ...openDeck(target, store.record(setId).state, groupId), focus: true });
    },
    /** Fold the card into its bar so a reply can be read. Returns how to bring it back. */
    tuck() {
      if (!deck || deck.hidden) return () => {};
      change({ ...deck, hidden: true });
      return () => change(deck);
    },
  };
}
