import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronLeft, ChevronUp, Info, X } from 'lucide-react';
import { DECISION_SKIP, decisionEntries, type DecisionEntry, type DecisionSet } from '@lucidity/shared';
import { advanceDeck, deckEntry, type Deck } from '../src/decisionDeck';
import type { DecisionStore } from '../src/decisionStore';
import { DecisionAnswers } from './DecisionAnswers';
import { DecisionChoices } from './DecisionChoices';
import { DecisionDetail, DecisionWarning } from './DecisionDetail';

function IconAction({ label, title = label, onClick, children }: { label: string; title?: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="decision-button is-icon" aria-label={label} title={title} onClick={onClick}>{children}</button>;
}

/** What sits above the composer for one set: a card, a quote while asking, or the way back. */
export function DecisionDock({ set, deck, store, active, asking, blocked, onDeck, onClose, onDismiss, onSend, onOpenTask }: {
  set: DecisionSet; deck: Deck; store: DecisionStore; active: boolean;
  /** The question being typed about, if any. */
  asking?: DecisionEntry;
  /** The composer cannot send, so the answers cannot either. */
  blocked: boolean;
  onDeck: (deck: Deck) => void;
  /** Close from the card, handing focus back to the reply. */
  onClose: () => void;
  /** Drop the card from beside the composer, where focus belongs. */
  onDismiss: () => void;
  onSend: () => void;
  onOpenTask?: (taskId: string) => void;
}) {
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { state, errors } = store.record(set.id);
  const entries = decisionEntries(set);
  const entry = deckEntry(set, deck), { item, key } = entry;
  const index = Math.min(deck.index, entries.length - 1);
  const panel = useRef<HTMLElement>(null), refocus = useRef(false);
  const open = !deck.tucked && !asking;

  /** A move made from inside the dock keeps keyboard focus inside it. */
  const go = (next: Deck) => { refocus.current = true; onDeck({ ...next, typing: false }); };
  const question = (at: number) => go({ ...deck, index: at, screen: 'question', tucked: false });
  const escape = () => deck.screen === 'detail' ? question(index) : onClose();
  const choose = (choiceId: string) => {
    if (store.mark(set.id, key, choiceId)) go(advanceDeck(set, store.record(set.id).state, deck));
  };

  useLayoutEffect(() => {
    if (!deck.focus) return;
    panel.current?.focus({ preventScroll: true });
    onDeck({ ...deck, focus: false });
  }, [deck.focus]);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (panel.current && !panel.current.contains(document.activeElement)) panel.current.focus({ preventScroll: true });
  }, [deck.screen, deck.index, deck.tucked]);

  // Clicking the transcript leaves nothing focused. Escape still closes the card, while
  // keys typed in the composer or any other control never reach this.
  const latestEscape = useRef(escape); latestEscape.current = escape;
  useEffect(() => {
    if (!active || !open || typeof window === 'undefined') return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.target !== document.body || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      latestEscape.current();
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [active, open]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    // A held key must not walk through the questions.
    if (event.repeat) { if (event.key === 'Enter' || event.key === ' ') event.preventDefault(); return; }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); escape(); return; }
    if (deck.screen === 'answers') return;
    const pressed = event.key.toLowerCase();
    const choice = entry.group.choices[Number(pressed) - 1];
    if (choice) choose(choice.id);
    else if (pressed === 's') choose(DECISION_SKIP);
    else return;
    event.preventDefault();
  };

  if (asking) return <div className="decision-quote" role="group" aria-label="Asking about">
    <div><small>Asking about</small><p>{asking.item.title}</p></div>
    <IconAction label="Stop asking about this question" onClick={onDismiss}><X size={15} /></IconAction>
  </div>;

  if (deck.tucked) return <div className="decision-return" role="group" aria-label={`Questions: ${set.title}`}>
    <button type="button" className="decision-button" onClick={() => question(index)}>
      Back to question {index + 1} of {entries.length}<ChevronUp size={14} aria-hidden="true" />
    </button>
    <IconAction label="Close questions" onClick={onDismiss}><X size={15} /></IconAction>
  </div>;

  const close = <IconAction label="Close" title="Close · Esc" onClick={onClose}><X size={15} /></IconAction>;
  const choices = (className = '') => <DecisionChoices key={key} entry={entry} mark={state.marks[key]} disabled={store.locked(set.id, key)}
    className={className} onChoose={choose} />;
  return <section ref={panel} className={`decision-dock is-${deck.screen}`} tabIndex={-1} onKeyDown={onKeyDown}
    aria-label={`Questions: ${set.title}`}>
    {deck.screen === 'question' && <>
      <header>
        {index > 0 && <IconAction label="Previous question" onClick={() => question(index - 1)}><ChevronLeft size={16} /></IconAction>}
        <button type="button" className="decision-button decision-position" title="Your answers" onClick={() => go({ ...deck, screen: 'answers' })}>
          {index + 1} of {entries.length}<ChevronDown size={13} aria-hidden="true" />
        </button>
        <span className="spacer" />
        {(item.taskId || item.detail) && <IconAction label="Details" onClick={() => go({ ...deck, screen: 'detail' })}><Info size={15} /></IconAction>}
        {close}
      </header>
      <div className="decision-scroll">
        <h3>{item.title}</h3>
        {item.reason && <p className="decision-reason">{item.reason}</p>}
        {item.warning && <DecisionWarning text={item.warning} />}
        {state.applied.includes(key) && <p className="decision-muted">This task is already closed.</p>}
        {errors[key] && <p className="decision-error" role="alert">{errors[key]}</p>}
      </div>
      {choices()}
    </>}
    {deck.screen === 'detail' && <>
      <header>
        <IconAction label="Back to question" onClick={() => question(index)}><ChevronLeft size={16} /></IconAction>
        <span className="spacer" />
        {close}
      </header>
      <div className="decision-reading">
        <DecisionDetail key={key} item={item} store={store} onOpenTask={onOpenTask} />
        {choices('is-floating')}
      </div>
    </>}
    {deck.screen === 'answers' && <>
      <header><h3>Your answers</h3><span className="spacer" />{close}</header>
      <DecisionAnswers set={set} store={store} blocked={blocked} onOpen={question} onSend={onSend} />
    </>}
    {store.storageError && <p className="decision-error" role="alert">{store.storageError}</p>}
    <span className="sr-only" role="status">{deck.screen === 'question' ? `Question ${index + 1} of ${entries.length}: ${item.title}` : ''}</span>
  </section>;
}
