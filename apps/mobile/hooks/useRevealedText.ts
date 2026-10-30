import * as React from 'react';

/** Drain large token bursts faster while revealing small arrivals a few characters at a time. */
const REVEAL_MIN_STEP = 2;
const REVEAL_DIVISOR = 5;

/**
 * Smoothly reveal `target` a frame at a time while a reply streams, decoupling the on-screen
 * cadence from the lumpy arrival of tokens. Only a reply that is already streaming when this bubble
 * mounts animates. A settled/historical bubble shows its full text at once, so reopening a
 * transcript never re-types it. Interrupted and settled replies show all saved text immediately;
 * resuming a stream restarts the reveal loop.
 */
export function useRevealedText(target: string, streaming: boolean): string {
  const animatedRef = React.useRef(streaming);
  const [shown, setShown] = React.useState(streaming ? '' : target);
  const shownRef = React.useRef(shown);
  const targetRef = React.useRef(target);
  const streamingRef = React.useRef(streaming);
  shownRef.current = shown;
  targetRef.current = target;
  streamingRef.current = streaming;

  // Restart the reveal loop when an interrupted turn resumes streaming.
  React.useEffect(() => {
    if (!animatedRef.current) return;
    let raf = 0;
    const tick = () => {
      const t = targetRef.current;
      const s = t.startsWith(shownRef.current) ? shownRef.current : '';
      if (s.length < t.length) {
        const step = Math.max(
          REVEAL_MIN_STEP,
          Math.ceil((t.length - s.length) / REVEAL_DIVISOR),
        );
        const next = t.slice(0, s.length + step);
        shownRef.current = next;
        setShown(next);
        raf = requestAnimationFrame(tick);
      } else {
        if (shownRef.current !== t) {
          shownRef.current = t;
          setShown(t);
        }
        if (streamingRef.current) raf = requestAnimationFrame(tick);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [streaming]);

  // A non-animating bubble mirrors its target verbatim whenever it changes.
  React.useEffect(() => {
    if (animatedRef.current) return;
    if (shownRef.current !== target) {
      shownRef.current = target;
      setShown(target);
    }
  }, [target]);

  // Steering can replace this bubble's content before the next animation frame.
  // Never paint text that belongs to the segment above the new instruction.
  return streaming ? (target.startsWith(shown) ? shown : '') : target;
}
