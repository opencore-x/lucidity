import { useEffect, useMemo, useRef, useState } from 'react';
import { DecisionStore } from '../src/decisionStore';
import { asksAboutQuestion, conversationDecisions, deckEntry, openDeck, type Deck } from '../src/decisionDeck';
import type { Message } from '../src/protocol';
import { api } from './api';

/** The account's answers, and which card each conversation has open. */
export function useDecisions(accountId: string, workspaceId: string | undefined, messages: Message[] | undefined, draft: string) {
  const [store] = useState(() => new DecisionStore(accountId, api, localStorage));
  useEffect(() => { store.start(); return () => store.dispose(); }, [store]);
  const [decks, setDecks] = useState<Record<string, Deck | undefined>>({});
  const opener = useRef<HTMLElement | null>(null);
  const sets = useMemo(() => conversationDecisions(messages ?? []), [messages]);
  const saved = workspaceId ? decks[workspaceId] : undefined;
  const set = saved && sets.find(candidate => candidate.id === saved.setId);
  const deck = set ? saved : undefined;
  /** The question in front of the person, which the composer is then about. */
  const question = set && deck && !deck.tucked && deck.screen !== 'answers' ? deckEntry(set, deck) : undefined;
  const asking = question && deck?.typing && asksAboutQuestion(draft) ? question : undefined;
  const change = (next: Deck | undefined) => { if (workspaceId) setDecks(current => ({ ...current, [workspaceId]: next })); };
  return {
    store, set, deck, question, asking, change,
    open(setId: string) {
      const target = sets.find(candidate => candidate.id === setId);
      if (!target) return;
      opener.current = document.activeElement as HTMLElement | null;
      const { state, sent } = store.record(setId);
      change({ ...openDeck(target, state, sent), focus: true });
    },
    /** Close the card and hand focus back to the button that opened it. */
    close() {
      change(undefined);
      if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    },
    /** Answers sent from a card in this conversation, which may no longer be the one on screen. */
    sent(sentFrom: string, setId: string) {
      setDecks(current => current[sentFrom]?.setId === setId ? { ...current, [sentFrom]: undefined } : current);
    },
    typed(text: string) {
      if (question && deck && !!deck.typing !== asksAboutQuestion(text)) change({ ...deck, typing: asksAboutQuestion(text) });
    },
    /** Get out of the way of a reply. Returns how to bring the card back if sending fails. */
    tuck() {
      if (!deck || deck.tucked) return () => {};
      change(deck.screen === 'answers' ? undefined : { ...deck, screen: 'question', tucked: true, typing: false });
      return () => change(deck);
    },
  };
}
