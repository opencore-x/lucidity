import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowLeft, ChevronRight, List, Undo2, X } from 'lucide-react';
import { DECISION_SKIP, decisionKey, decisionShortTitle, groupProgress, pendingChanges, type DecisionSet } from '@lucidity/shared';
import { advanceDeck, deckForKey, deckGroup, deckItem, hasUndecided, openDeck, type Deck } from '../src/decisionDeck';
import type { DecisionStore } from '../src/decisionStore';
import { IconButton } from './ui';
import { DecisionChoices } from './DecisionChoices';
import { DecisionDetail, DecisionWarning } from './DecisionDetail';
import { DecisionList } from './DecisionList';
import { DecisionReview } from './DecisionReview';

/** One set docked above the composer: a card at a time, or a slim bar once hidden. */
export function DecisionDock({ set, deck, store, active, onDeck, onReport }: {
  set: DecisionSet; deck: Deck; store: DecisionStore; active: boolean;
  onDeck: (deck: Deck) => void; onReport: (text: string) => void;
}) {
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { state, errors } = store.record(set.id);
  const group = deckGroup(set, deck), item = deckItem(set, deck);
  const index = group.items.indexOf(item), key = decisionKey(group.id, item.id);
  const panel = useRef<HTMLElement>(null), resume = useRef<HTMLButtonElement>(null), refocus = useRef(false);

  /** A move made from inside the dock keeps keyboard focus inside it. */
  const go = (next: Deck) => { refocus.current = true; onDeck(next); };
  const hide = () => go({ ...deck, hidden: true });
  const back = () => go({ ...deck, screen: 'card' });
  const escape = () => deck.screen === 'detail' || deck.screen === 'list' ? back() : hide();
  const choose = (choiceId: string) => {
    if (store.mark(set.id, key, choiceId)) go(advanceDeck(set, store.record(set.id).state, deck));
  };
  const undo = () => {
    const undone = store.undoMark(set.id, group.id);
    if (undone) go(deckForKey(set, deck, undone));
  };

  useLayoutEffect(() => {
    if (!deck.focus) return;
    panel.current?.focus({ preventScroll: true });
    onDeck({ ...deck, focus: false });
  }, [deck.focus]);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (deck.hidden) resume.current?.focus({ preventScroll: true });
    else if (panel.current && !panel.current.contains(document.activeElement)) panel.current.focus({ preventScroll: true });
  }, [deck.hidden, deck.screen, deck.groupId, deck.index]);

  // Clicking the transcript leaves nothing focused. Escape still hides the card, while
  // keys typed in the composer or any other control never reach this.
  const latestEscape = useRef(escape); latestEscape.current = escape;
  useEffect(() => {
    if (!active || deck.hidden || typeof window === 'undefined') return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.target !== document.body || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      latestEscape.current();
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [active, deck.hidden]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    // A held key must not walk through the cards.
    if (event.repeat) { if (event.key === 'Enter' || event.key === ' ') event.preventDefault(); return; }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); escape(); return; }
    if (deck.screen !== 'card' && deck.screen !== 'detail') return;
    const pressed = event.key.toLowerCase();
    const choice = group.choices[Number(pressed) - 1];
    if (choice) choose(choice.id);
    else if (pressed === 's') choose(DECISION_SKIP);
    else if (pressed === 'u') undo();
    else if (pressed === 'l') go({ ...deck, screen: 'list' });
    else return;
    event.preventDefault();
  };

  const undecided = hasUndecided(set, state);
  const pending = pendingChanges(set, state).length;
  if (deck.hidden) {
    // A finished set needs no reminder. Its summary in the chat still opens it.
    if (!undecided && !pending) return null;
    return <div className="decision-bar" role="group" aria-label={`Decisions: ${set.title}`}>
      <span>{undecided ? `${decisionShortTitle(item.title)} · ${index + 1} of ${group.items.length}` : `All decided · ${pending} to apply`}</span>
      <button ref={resume} type="button" onClick={() => go({ ...deck, screen: 'card', hidden: false })}>Back to card</button>
      <button type="button" onClick={() => go({ ...deck, screen: 'review', hidden: false })}>Review</button>
    </div>;
  }

  const progress = groupProgress(group, state);
  const where = `${group.title} · ${index + 1} of ${group.items.length}`;
  const locked = store.locked(set.id, key);
  const suggested = group.choices.find(choice => choice.id === item.suggested);
  const choices = (className: string) => <DecisionChoices group={group} item={item} mark={state.marks[key]} disabled={locked}
    shortcuts className={className} onChoose={choose} />;
  return <section ref={panel} className={`decision-dock is-${deck.screen}`} tabIndex={-1} onKeyDown={onKeyDown}
    aria-label={`Decisions: ${set.title}`}>
    <header>
      {deck.screen !== 'card' && <IconButton label="Back to card" onClick={back}><ArrowLeft size={15} /></IconButton>}
      <span className="decision-where">{deck.screen === 'review' ? `Review · ${set.title}` : deck.screen === 'list' ? group.title : where}</span>
      {deck.screen === 'card' && <IconButton label="Show list" title="Show list · L" onClick={() => go({ ...deck, screen: 'list' })}><List size={15} /></IconButton>}
      {deck.screen === 'list' && <button type="button" className="decision-link" onClick={() => go({ ...deck, screen: 'review' })}>Review</button>}
      <IconButton label="Hide decision card" title="Hide · Esc" onClick={hide}><X size={15} /></IconButton>
    </header>
    {deck.screen === 'card' && <>
      <div className="decision-progress" aria-hidden="true"><i style={{ width: `${(100 * (progress.total - progress.left)) / progress.total}%` }} /></div>
      <div className="decision-scroll">
        <h3>{item.title}</h3>
        {(suggested || item.reason) && <p className="decision-reason">{suggested && <strong>Suggested: {suggested.label}. </strong>}{item.reason}</p>}
        {item.warning && <DecisionWarning text={item.warning} />}
        {errors[key] && <p className="decision-error" role="alert">{errors[key]}</p>}
      </div>
      <div className="decision-links">
        {(item.taskId || item.detail) && <button type="button" className="decision-link" onClick={() => go({ ...deck, screen: 'detail' })}>Read more<ChevronRight size={13} aria-hidden="true" /></button>}
        <span className="spacer" />
        {state.applied.includes(key) && <span className="decision-applied">Applied</span>}
        <button type="button" className="decision-quiet" title="Undo last mark · U" disabled={!store.canUndoMark(set.id)} onClick={undo}><Undo2 size={13} aria-hidden="true" />Undo</button>
      </div>
      {choices('')}
    </>}
    {deck.screen === 'detail' && <div className="decision-reading">
      <DecisionDetail key={key} item={item} store={store} />
      {choices('is-floating')}
    </div>}
    {deck.screen === 'list' && <DecisionList setId={set.id} group={group} store={store}
      onOpen={next => go({ ...deck, index: next, screen: 'card' })} />}
    {deck.screen === 'review' && <DecisionReview set={set} store={store} onReport={onReport}
      onOpen={target => go(deckForKey(set, deck, target))}
      onNext={undecided ? () => go(openDeck(set, store.record(set.id).state)) : undefined}
      onUndoMark={undo} />}
    {store.storageError && <p className="decision-error" role="alert">{store.storageError}</p>}
    <span className="sr-only" role="status">{deck.screen === 'card' ? `Item ${index + 1} of ${group.items.length}: ${item.title}` : ''}</span>
  </section>;
}
