import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

const LATEST_TOLERANCE = 8;
const FOLLOW_DISTANCE = 60;

/** Follow rendered growth, including buffered text and late-loading images. */
export function useChatScroll(key: string | undefined, visible: boolean, follow: RefObject<boolean>, dock: RefObject<HTMLDivElement | null>, cacheKey?: string) {
  const viewport = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const workspace = useRef(key);
  const expected = useRef(0);
  const findHold = useRef(false);
  const resumeAfterFind = useRef(false);
  const scrollInitialized = useRef<string | undefined>(undefined);
  const [readingHistory, setReadingHistory] = useState(false);
  const [showLatest, setShowLatest] = useState(false);
  useLayoutEffect(() => {
    if (workspace.current !== key) { follow.current = true; workspace.current = key; }
    setReadingHistory(!follow.current);
    const element = viewport.current, contents = body.current, latest = end.current, composer = dock.current;
    if (!element || !contents || !latest || !visible) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame: number | undefined, previous = 0;
    expected.current = element.scrollTop;
    const stop = () => { if (frame !== undefined) cancelAnimationFrame(frame); frame = undefined; };
    const write = (top: number) => { element.scrollTop = top; expected.current = element.scrollTop; };
    const storageKey = cacheKey && key ? cacheKey + ':scroll' : undefined;
    const savePosition = () => {
      if (!storageKey) return;
      try { localStorage.setItem(storageKey, JSON.stringify({ workspace: key, top: follow.current ? null : element.scrollTop })); }
      catch { /* the current scroll position still works */ }
    };
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const rememberPosition = () => { clearTimeout(saveTimer); saveTimer = setTimeout(savePosition, 150); };
    const distanceFromBottom = () => element.scrollHeight - element.scrollTop - element.clientHeight;
    const nearLatest = () => {
      if (distanceFromBottom() <= 2) return true;
      const viewportBottom = element.getBoundingClientRect().top + element.clientTop + element.clientHeight;
      const visibleBottom = Math.min(viewportBottom, composer?.getBoundingClientRect().top ?? viewportBottom);
      return latest.getBoundingClientRect().bottom <= visibleBottom + LATEST_TOLERANCE;
    };
    const sync = () => {
      setReadingHistory(!follow.current);
      setShowLatest(!follow.current && !nearLatest());
    };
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
      sync();
      if (!follow.current || frame !== undefined) return;
      previous = 0;
      frame = requestAnimationFrame(tick);
    };
    const scroll = () => {
      if (follow.current && Math.abs(element.scrollTop - expected.current) < 1) return;
      follow.current = !findHold.current && (distanceFromBottom() < FOLLOW_DISTANCE || nearLatest());
      sync();
      if (!follow.current) stop();
      rememberPosition();
    };
    const pause = () => { follow.current = false; sync(); stop(); };
    const wheel = (event: WheelEvent) => { if (event.deltaY < 0) pause(); };
    const keyboard = (event: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) pause();
    };
    if (storageKey && scrollInitialized.current === undefined) {
      scrollInitialized.current = key;
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
        if (saved?.workspace === key && typeof saved.top === 'number' && Number.isFinite(saved.top) && saved.top >= 0) {
          follow.current = false;
          write(saved.top);
        }
      } catch { /* use the usual follow behavior */ }
    }
    if (follow.current) write(element.scrollHeight - element.clientHeight);
    sync();
    const observer = new ResizeObserver(grow);
    observer.observe(contents);
    observer.observe(element);
    if (composer) observer.observe(composer);
    element.addEventListener('scroll', scroll, { passive: true });
    element.addEventListener('wheel', wheel, { passive: true });
    element.addEventListener('touchstart', pause, { passive: true });
    element.addEventListener('keydown', keyboard);
    motion.addEventListener('change', grow);
    return () => {
      if (saveTimer !== undefined) { clearTimeout(saveTimer); savePosition(); }
      stop(); observer.disconnect();
      element.removeEventListener('scroll', scroll);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('touchstart', pause);
      element.removeEventListener('keydown', keyboard);
      motion.removeEventListener('change', grow);
    };
  }, [key, visible, follow, dock, cacheKey]);
  const jumpToLatest = useCallback(() => {
    const element = viewport.current;
    findHold.current = false;
    resumeAfterFind.current = false;
    follow.current = true;
    setReadingHistory(false);
    setShowLatest(false);
    if (element) {
      element.scrollTop = element.scrollHeight - element.clientHeight;
      // New text may arrive before the jump's scroll event is delivered.
      expected.current = element.scrollTop;
    }
    if (cacheKey) {
      try { localStorage.removeItem(cacheKey + ':scroll'); } catch { /* the current scroll position still works */ }
    }
  }, [cacheKey, follow]);
  const holdFindMatch = useCallback((hold: boolean, restore = false) => {
    if (hold === findHold.current) return;
    findHold.current = hold;
    if (hold) {
      resumeAfterFind.current = follow.current;
      follow.current = false;
      setReadingHistory(true);
    } else {
      if (restore && resumeAfterFind.current) jumpToLatest();
      resumeAfterFind.current = false;
    }
  }, [follow, jumpToLatest]);
  return { viewport, body, end, readingHistory, showLatest, jumpToLatest, holdFindMatch };
}
