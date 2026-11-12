import * as React from 'react';
import type { AskMessage } from './useLucidAsk';
import { isPendingTurn } from '../lib/chat-transcript';

/** Delay connection copy, without delaying delivery, recovery or terminal errors. */
export function useTurnConnectionNotice(message: AskMessage) {
  const phase = isPendingTurn(message) ? 'pending'
    : message.state === 'interrupted' ? 'recovering' : null;
  const [gate, setGate] = React.useState({ id: message.id, phase, expired: false });
  const same = gate.id === message.id && gate.phase === phase;
  if (!same) setGate({ id: message.id, phase, expired: false });

  React.useEffect(() => {
    if (!phase) return;
    const timer = setTimeout(() => setGate({ id: message.id, phase, expired: true }), 2_000);
    return () => clearTimeout(timer);
  }, [message.id, phase]);

  return phase === null || (same && gate.expired);
}
