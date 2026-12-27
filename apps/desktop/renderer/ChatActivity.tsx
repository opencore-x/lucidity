import { useEffect, useRef, useState } from 'react';
import { THINKING_WORDS, formatElapsed, orbStateForTurn, toolLineLabel, type ToolMark } from '@lucidity/shared/chat-activity';
import { ThinkingOrb } from './ThinkingOrb';
import { observeVisibility } from './visibility';
import { providerRetrySecondsLeft, providerRetryText, turnElapsedSeconds, type ProviderRetry } from '@lucidity/shared';

export function ChatActivity({ tools, hasText, paused = false, compacting = false, retrying, startedAt, waitingOnJob }: {
  tools: ToolMark[]; hasText: boolean; paused?: boolean; compacting?: boolean; retrying?: ProviderRetry; startedAt?: number; waitingOnJob?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [, tick] = useState(0);
  const seconds = turnElapsedSeconds({ startedAt });
  const [word, setWord] = useState(() => THINKING_WORDS[Math.floor(Math.random() * THINKING_WORDS.length)]!);
  // The frame only says how long to wait, so count from when this attempt first showed.
  const attempt = retrying ? `${retrying.attempt}/${retrying.maxRetries}` : '';
  const [attemptShownAt, setAttemptShownAt] = useState(() => Date.now());
  const retryActive = !!retrying;
  const jobWait = !paused && !compacting && !retryActive ? waitingOnJob : undefined;
  useEffect(() => { setAttemptShownAt(Date.now()); }, [attempt]);
  useEffect(() => root.current ? observeVisibility(root.current, setVisible) : undefined, []);
  useEffect(() => {
    if (!visible || jobWait || (startedAt === undefined && !retryActive)) return;
    const timer = setInterval(() => tick(value => value + 1), 1000);
    return () => clearInterval(timer);
  }, [visible, startedAt, retryActive, jobWait]);
  useEffect(() => {
    if (!visible || paused || hasText || jobWait) return;
    const timer = setInterval(() => setWord(previous => {
      const rest = THINKING_WORDS.filter(value => value !== previous);
      return rest[Math.floor(Math.random() * rest.length)]!;
    }), 1800);
    return () => clearInterval(timer);
  }, [visible, paused, hasText, jobWait]);
  const retryLabel = retrying ? providerRetryText(retrying, providerRetrySecondsLeft(retrying, attemptShownAt, Date.now())) : undefined;
  const label = paused ? 'Needs you' : compacting ? 'Compacting context…' : retryLabel ?? waitingOnJob ?? (!hasText ? `${word}…` : tools.length ? toolLineLabel(tools, true) : '');
  return <div ref={root} className="chat-activity" role="status" aria-label={paused ? 'Needs you' : compacting ? 'Compacting context' : retryLabel ?? waitingOnJob ?? 'Lucid is working'}>
    <ThinkingOrb state={jobWait ? 'searching' : orbStateForTurn(tools, hasText)} paused={paused || !!jobWait} />
    <span className={hasText && tools.length && !waitingOnJob ? 'tool-label' : undefined} aria-hidden="true">{label}</span>
    {!jobWait && seconds !== undefined && <span className="activity-elapsed" aria-hidden="true">{formatElapsed(seconds)}</span>}
  </div>;
}
