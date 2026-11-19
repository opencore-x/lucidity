import { useEffect, useRef, useState } from 'react';

const tips = ['@lucid for a private AI reply', 'Shift+Enter for a new line'];

/** At most two brief hints per Chat session, with a quiet interval between them. */
export function useChatComposerTip(enabled: boolean) {
  const [text, setText] = useState('');
  const progress = useRef({ next: 0, after: 0 });
  useEffect(() => {
    setText('');
    if (!enabled) return;
    let show: ReturnType<typeof setTimeout>, hide: ReturnType<typeof setTimeout>;
    const schedule = () => {
      if (progress.current.next >= tips.length) return;
      show = setTimeout(() => {
        setText(tips[progress.current.next++]);
        progress.current.after = Date.now() + 120_000;
        hide = setTimeout(() => { setText(''); schedule(); }, 8_000);
      }, Math.max(4_000, progress.current.after - Date.now()));
    };
    schedule();
    return () => { clearTimeout(show); clearTimeout(hide); };
  }, [enabled]);
  return enabled ? text : '';
}
