import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Keep long prompts readable without hiding the original from copy or expansion. */
export function ExpandableMessage({ text, preview: previewContent, children, hasMore = false, onExpand }: {
  text: string; preview?: ReactNode; children: ReactNode; hasMore?: boolean; onExpand?: () => void;
}) {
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
  return <div className={`expandable-message${overflowing || expanded || hasMore ? ' message-long' : ''}`}>
    <div ref={preview} className="message-preview message-measure" aria-hidden="true" data-preview-text={text} />
    {expanded || (!overflowing && !hasMore) ? children : <div className="message-preview">{previewContent ?? text}</div>}
    {(overflowing || expanded || hasMore) && <button type="button" className="message-expand" aria-expanded={expanded}
      onClick={() => { if (!expanded) onExpand?.(); setExpanded(value => !value); }}>{expanded ? 'Show less' : 'Read more'}</button>}
  </div>;
}
