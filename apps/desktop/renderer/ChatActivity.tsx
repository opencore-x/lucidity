import { useEffect, useRef, useState } from 'react';
import { THINKING_WORDS, formatElapsed, orbStateForTurn, toolLineLabel, type ToolMark } from '@lucidity/shared/chat-activity';
import { ThinkingOrb } from './ThinkingOrb';
import { observeVisibility } from './visibility';
import { turnElapsedSeconds } from '@lucidity/shared';

export function ChatActivity({ tools, hasText, paused = false, compacting = false, startedAt }: {
  tools: ToolMark[]; hasText: boolean; paused?: boolean; compacting?: boolean; startedAt?: number;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [, tick] = useState(0);
  const seconds = turnElapsedSeconds({ startedAt });
  const [word, setWord] = useState(() => THINKING_WORDS[Math.floor(Math.random() * THINKING_WORDS.length)]!);
  useEffect(() => root.current ? observeVisibility(root.current, setVisible) : undefined, []);
  useEffect(() => {
    if (!visible || startedAt === undefined) return;
    const timer = setInterval(() => tick(value => value + 1), 1000);
    return () => clearInterval(timer);
  }, [visible, startedAt]);
  useEffect(() => {
    if (!visible || paused || hasText) return;
    const timer = setInterval(() => setWord(previous => {
      const rest = THINKING_WORDS.filter(value => value !== previous);
      return rest[Math.floor(Math.random() * rest.length)]!;
    }), 1800);
    return () => clearInterval(timer);
  }, [visible, paused, hasText]);
  const label = paused ? 'Needs you' : compacting ? 'Compacting context…' : !hasText ? `${word}…` : tools.length ? toolLineLabel(tools, true) : '';
  return <div ref={root} className="chat-activity" role="status" aria-label={paused ? 'Needs you' : compacting ? 'Compacting context' : 'Lucid is working'}>
    <ThinkingOrb state={orbStateForTurn(tools, hasText)} paused={paused} />
    <span className={hasText && tools.length ? 'tool-label' : undefined} aria-hidden="true">{label}</span>
    {seconds !== undefined && <span className="activity-elapsed" aria-hidden="true">{formatElapsed(seconds)}</span>}
  </div>;
}
