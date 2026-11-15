import { useEffect, useRef, useState } from 'react';

/** Animate a live name change, never hydration or hover. */
export function WorktreeTitle({ name }: { name: string }) {
  const previous = useRef(name);
  const [reveal, setReveal] = useState<{ name: string; text: string }>();
  useEffect(() => {
    const before = previous.current;
    previous.current = name;
    if (before === name) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (motion.matches || document.hidden) return;
    const characters = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name)].map(part => part.segment);
    let count = 0;
    setReveal({ name, text: '' });
    const timer = setInterval(() => {
      count++;
      setReveal(count >= characters.length ? undefined : { name, text: characters.slice(0, count).join('') });
      if (count >= characters.length) clearInterval(timer);
    }, Math.max(12, Math.min(35, 700 / characters.length)));
    const finish = () => { clearInterval(timer); setReveal(undefined); };
    const visibility = () => { if (document.hidden) finish(); };
    motion.addEventListener('change', finish);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      clearInterval(timer);
      motion.removeEventListener('change', finish);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [name]);
  const typing = reveal?.name === name;
  return <span className="worktree-title" aria-hidden="true">
    <span className={`worktree-descriptive-name ${typing ? 'is-typing' : ''}`}>{typing ? reveal.text : name}</span>
  </span>;
}
