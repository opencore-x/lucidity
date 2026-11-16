import { useEffect, useRef, useState } from 'react';
import { errorText } from '../src/errorText';
import type { Requests } from '../src/protocol';
import { ExpandableMessage } from './ExpandableMessage';

async function readText(input: Requests['pastedText']['input']) {
  const { api } = await import('./api');
  return api.request('pastedText', input);
}

export function PastedMessage({ workspaceId, requestId, index, name, compact = false }: {
  workspaceId: string; requestId: string; index: number; name: string; compact?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<{ text: string; nextOffset?: number }>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    let stale = false, started = false;
    const observer = new IntersectionObserver(entries => {
      if (started || !entries.some(entry => entry.isIntersecting)) return;
      started = true; observer.disconnect(); setError(''); setLoading(true);
      void readText({ workspaceId, requestId, index })
        .then(value => { if (!stale) setPage(value); })
        .catch(cause => { if (!stale) setError(errorText(cause)); })
        .finally(() => { if (!stale) setLoading(false); });
    }, { rootMargin: '200px' });
    if (root.current) observer.observe(root.current);
    return () => { stale = true; alive.current = false; observer.disconnect(); };
  }, [workspaceId, requestId, index, retry]);

  const expand = async () => {
    if (!page || page.nextOffset === undefined || loading) return;
    setLoading(true); setError('');
    let next = page;
    try {
      while (next.nextOffset !== undefined) {
        const chunk = await readText({ workspaceId, requestId, index, offset: next.nextOffset, limit: 32_000 });
        if (!alive.current) return;
        if (chunk.nextOffset !== undefined && chunk.nextOffset <= next.nextOffset) throw new Error('Could not load the rest of this text.');
        next = { text: next.text + chunk.text, nextOffset: chunk.nextOffset };
      }
      setPage(next);
    } catch (cause) { if (alive.current) setError(errorText(cause)); }
    finally { if (alive.current) setLoading(false); }
  };

  if (compact) return <div ref={root} className="queued-pasted-text">
    {page?.text ?? (error ? 'Pasted text preview unavailable' : 'Loading pasted text…')}
  </div>;

  return <div ref={root} className="pasted-message">
    {page ? <ExpandableMessage text={page.text} hasMore={page.nextOffset !== undefined} onExpand={() => void expand()}>
      <div className="pasted-message-text">{page.text}</div>
    </ExpandableMessage> : <span className="pasted-message-status">{loading ? 'Loading pasted text…' : name}</span>}
    {page && loading && <span className="pasted-message-status" role="status">Loading full text…</span>}
    {error && <div className="pasted-message-status" role="status">{error} <button className="text-button"
      onClick={() => page ? void expand() : setRetry(value => value + 1)}>Try again</button></div>}
  </div>;
}
