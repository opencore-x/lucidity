import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Follow rendered growth, including buffered text and late-loading images. */
export function useChatScroll(key: string | undefined, visible: boolean, follow: RefObject<boolean>) {
  const viewport = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const workspace = useRef(key);
  const [readingHistory, setReadingHistory] = useState(false);
  useLayoutEffect(() => {
    if (workspace.current !== key) { follow.current = true; workspace.current = key; }
    setReadingHistory(!follow.current);
    const element = viewport.current, contents = body.current;
    if (!element || !contents || !visible) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame: number | undefined, expected = element.scrollTop, previous = 0;
    const stop = () => { if (frame !== undefined) cancelAnimationFrame(frame); frame = undefined; };
    const write = (top: number) => { element.scrollTop = top; expected = element.scrollTop; };
    const tick = (now: number) => {
      frame = undefined;
      if (!follow.current) return;
      const target = Math.max(0, element.scrollHeight - element.clientHeight);
      const distance = target - element.scrollTop;
      const elapsed = previous ? Math.min(now - previous, 64) : 16;
      previous = now;
      write(Math.abs(distance) < 0.75 || motion.matches ? target
        : element.scrollTop + distance * (1 - Math.exp(-elapsed / 65)));
      if (Math.abs(target - element.scrollTop) >= 0.75) frame = requestAnimationFrame(tick);
    };
    const grow = () => {
      setReadingHistory(!follow.current);
      if (!follow.current || frame !== undefined) return;
      previous = 0;
      frame = requestAnimationFrame(tick);
    };
    const scroll = () => {
      if (Math.abs(element.scrollTop - expected) < 1) return;
      follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 60;
      setReadingHistory(!follow.current);
      if (!follow.current) stop();
    };
    const pause = () => { follow.current = false; setReadingHistory(true); stop(); };
    const wheel = (event: WheelEvent) => { if (event.deltaY < 0) pause(); };
    const keyboard = (event: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) pause();
    };
    if (follow.current) write(element.scrollHeight - element.clientHeight);
    const observer = new ResizeObserver(grow);
    observer.observe(contents);
    observer.observe(element);
    element.addEventListener('scroll', scroll, { passive: true });
    element.addEventListener('wheel', wheel, { passive: true });
    element.addEventListener('touchstart', pause, { passive: true });
    element.addEventListener('keydown', keyboard);
    motion.addEventListener('change', grow);
    return () => {
      stop(); observer.disconnect();
      element.removeEventListener('scroll', scroll);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('touchstart', pause);
      element.removeEventListener('keydown', keyboard);
      motion.removeEventListener('change', grow);
    };
  }, [key, visible, follow]);
  const jumpToLatest = useCallback(() => {
    const element = viewport.current;
    follow.current = true;
    setReadingHistory(false);
    if (element) element.scrollTop = element.scrollHeight - element.clientHeight;
  }, [follow]);
  return { viewport, body, readingHistory, jumpToLatest };
}
