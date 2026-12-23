import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

const LATEST_TOLERANCE = 8;
const FOLLOW_DISTANCE = 60;
const EARLIER_DISTANCE = 240;
const GESTURE_IDLE_MS = 180;

type PagingScroll = { request: () => boolean; pending: () => boolean; revision?: string };

/** Follow rendered growth, including buffered text and late-loading images. */
export function useChatScroll(key: string | undefined, visible: boolean, follow: RefObject<boolean>,
  dock: RefObject<HTMLDivElement | null>, cacheKey?: string, paging?: PagingScroll) {
  const revision = paging?.revision;
  const viewport = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const workspace = useRef({ key, revision });
  const expected = useRef(0);
  const findHold = useRef(false);
  const resumeAfterFind = useRef(false);
  const scrollInitialized = useRef<string | undefined>(undefined);
  const pagingRef = useRef(paging);
  pagingRef.current = paging;
  const anchor = useRef<{ node: HTMLElement; top: number } | undefined>(undefined);
  const [anchoring, setAnchoring] = useState(false);
  const [shortHistory, setShortHistory] = useState(false);
  const releaseAnchor = useCallback(() => {
    if (!anchor.current) return;
    anchor.current = undefined;
    setAnchoring(false);
  }, []);
  const holdEarlierPosition = useCallback(() => {
    const element = viewport.current;
    if (!element || findHold.current) return;
    const top = element.getBoundingClientRect().top;
    const node = [...element.querySelectorAll<HTMLElement>('[data-message-id]')]
      .find(node => node.getBoundingClientRect().bottom > top);
    if (!node) return;
    follow.current = false;
    anchor.current = { node, top: node.getBoundingClientRect().top - top };
    setReadingHistory(true);
    setAnchoring(true);
  }, [follow]);
  const restoreAnchor = useCallback(() => {
    const element = viewport.current, saved = anchor.current;
    if (!element || !saved) return;
    if (!element.contains(saved.node)) { releaseAnchor(); return; }
    const offset = saved.node.getBoundingClientRect().top - element.getBoundingClientRect().top - saved.top;
    if (Math.abs(offset) > 0.25) {
      element.scrollTop += offset;
      expected.current = element.scrollTop;
    }
  }, [releaseAnchor]);
  const [readingHistory, setReadingHistory] = useState(false);
  const [showLatest, setShowLatest] = useState(false);
  useLayoutEffect(() => {
    releaseAnchor();
    if (workspace.current.key !== key || workspace.current.revision !== revision) {
      follow.current = true;
      workspace.current = { key, revision };
    }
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
    let lastTop = element.scrollTop, inputAt = -Infinity, used = false, upward = false;
    const demand = () => {
      if (!findHold.current && upward && !used && element.scrollTop <= EARLIER_DISTANCE)
        used = pagingRef.current?.request() ?? false;
    };
    const input = (towardEarlier: boolean, newGesture = false) => {
      const now = performance.now();
      if (newGesture || now - inputAt > GESTURE_IDLE_MS) used = false;
      inputAt = now;
      upward = towardEarlier;
    };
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
      // Keep the final easing steps moving when Chrome rounds scrollTop to a whole pixel.
      const step = Math.max(1, Math.abs(distance) * (1 - Math.exp(-elapsed / 65)));
      write(Math.abs(distance) <= 1 || motion.matches ? target : element.scrollTop + Math.sign(distance) * step);
      if (Math.abs(target - element.scrollTop) >= 0.75) frame = requestAnimationFrame(tick);
    };
    const grow = () => {
      setShortHistory(element.scrollHeight - element.clientHeight <= 8);
      restoreAnchor();
      sync();
      if (!follow.current || frame !== undefined) return;
      previous = 0;
      frame = requestAnimationFrame(tick);
    };
    const scroll = () => {
      const top = element.scrollTop, previousTop = lastTop;
      lastTop = top;
      if ((follow.current || anchor.current) && Math.abs(top - expected.current) < 1) return;
      if (anchor.current) {
        if (pagingRef.current?.pending()) holdEarlierPosition();
        else releaseAnchor();
      }
      if (top < previousTop && performance.now() - inputAt < 750) {
        upward = true;
        demand();
      }
      follow.current = !findHold.current && (distanceFromBottom() < FOLLOW_DISTANCE || nearLatest());
      sync();
      if (!follow.current) stop();
      rememberPosition();
    };
    const pause = () => { follow.current = false; sync(); stop(); };
    const wheel = (event: WheelEvent) => {
      input(event.deltaY < 0);
      if (event.deltaY < 0) { pause(); demand(); }
    };
    const pointer = () => { releaseAnchor(); input(false, true); };
    const touch = () => { pointer(); pause(); };
    const keyboard = (event: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) {
        releaseAnchor(); input(true, !event.repeat); pause(); demand();
      }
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
    lastTop = element.scrollTop;
    setShortHistory(element.scrollHeight - element.clientHeight <= 8);
    sync();
    const observer = new ResizeObserver(grow);
    observer.observe(contents);
    observer.observe(element);
    if (composer) observer.observe(composer);
    element.addEventListener('scroll', scroll, { passive: true });
    element.addEventListener('wheel', wheel, { passive: true });
    element.addEventListener('pointerdown', pointer, { passive: true });
    element.addEventListener('touchstart', touch, { passive: true });
    element.addEventListener('keydown', keyboard);
    motion.addEventListener('change', grow);
    return () => {
      if (saveTimer !== undefined) { clearTimeout(saveTimer); savePosition(); }
      stop(); observer.disconnect();
      element.removeEventListener('scroll', scroll);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('pointerdown', pointer);
      element.removeEventListener('touchstart', touch);
      element.removeEventListener('keydown', keyboard);
      motion.removeEventListener('change', grow);
    };
  }, [key, visible, follow, dock, cacheKey, revision, holdEarlierPosition, releaseAnchor, restoreAnchor]);
  useLayoutEffect(restoreAnchor);
  const jumpToLatest = useCallback(() => {
    const element = viewport.current;
    releaseAnchor();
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
  }, [cacheKey, follow, releaseAnchor]);
  const holdFindMatch = useCallback((hold: boolean, restore = false) => {
    if (hold === findHold.current) return;
    findHold.current = hold;
    if (hold) {
      releaseAnchor();
      resumeAfterFind.current = follow.current;
      follow.current = false;
      setReadingHistory(true);
    } else {
      if (restore && resumeAfterFind.current) jumpToLatest();
      resumeAfterFind.current = false;
    }
  }, [follow, jumpToLatest, releaseAnchor]);
  return { viewport, body, end, readingHistory, anchoring, shortHistory, showLatest, jumpToLatest, holdFindMatch, holdEarlierPosition };
}
