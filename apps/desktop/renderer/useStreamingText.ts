import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StreamingText } from './streamingText';

export function useStreamingText(text: string, live: boolean) {
  // Opening an existing conversation shows its current text immediately.
  const [buffer] = useState(() => new StreamingText(text));
  const [visible, setVisible] = useState(text);
  const wake = useRef(() => {});
  useLayoutEffect(() => {
    buffer.update(text, performance.now());
    if (!live) buffer.flush();
    wake.current();
  }, [text, live, buffer]);
  useEffect(() => {
    if (!live) { setVisible(buffer.flush()); return; }
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: ReturnType<typeof setTimeout> | undefined;
    let previous = performance.now();
    const stop = () => { clearTimeout(timer); timer = undefined; };
    const tick = () => {
      timer = undefined;
      const now = performance.now();
      setVisible(buffer.advance(now, now - previous));
      previous = now;
      sync();
    };
    const sync = () => {
      if (!live || motion.matches || document.hidden) {
        stop();
        setVisible(buffer.flush());
      } else if (timer === undefined && buffer.visible !== buffer.text) {
        previous = performance.now();
        timer = setTimeout(tick, 32);
      }
    };
    wake.current = sync;
    sync();
    motion.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      stop();
      wake.current = () => {};
      motion.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [live, buffer]);
  // Completion, cancellation and replacement must never hide authoritative text.
  return live && text.startsWith(visible) ? visible : text;
}
