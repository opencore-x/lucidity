import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Keep long prompts readable without hiding the original from copy or expansion. */
export function ExpandableMessage({ text, children }: { text: string; children: ReactNode }) {
  const preview = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  useLayoutEffect(() => {
    const node = preview.current;
    if (!node) return;
    const measure = () => setOverflowing(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text]);
  return <div className={`expandable-message${overflowing || expanded ? ' message-long' : ''}`}>
    <div ref={preview} className="message-preview message-measure" aria-hidden="true" data-preview-text={text} />
    {expanded || !overflowing ? children : <div className="message-preview">{text}</div>}
    {(overflowing || expanded) && <button type="button" className="message-expand" aria-expanded={expanded}
      onClick={() => setExpanded(value => !value)}>{expanded ? 'Show less' : 'Read more'}</button>}
  </div>;
}
