import { useEffect, useRef, useState } from 'react';
import { THINKING_WORDS, formatElapsed, orbStateForTurn, toolLineLabel, type ToolMark } from '@lucidity/shared/chat-activity';
import { ThinkingOrb } from './ThinkingOrb';
import { observeVisibility } from './visibility';

export function ChatActivity({ tools, hasText, paused = false, compacting = false }: {
  tools: ToolMark[]; hasText: boolean; paused?: boolean; compacting?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const started = useRef(Date.now());
  const [visible, setVisible] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [word, setWord] = useState(() => THINKING_WORDS[Math.floor(Math.random() * THINKING_WORDS.length)]!);
  useEffect(() => root.current ? observeVisibility(root.current, setVisible) : undefined, []);
  useEffect(() => {
    if (!visible || paused) return;
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started.current) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [visible, paused]);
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
    <span className="activity-elapsed" aria-hidden="true">{formatElapsed(seconds)}</span>
  </div>;
}
