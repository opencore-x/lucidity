import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { api, errorText } from './api';
import type { Requests } from '../src/protocol';
export function SearchPanel({
  workspaceId,
  onOpen,
  focusRequest = 0,
}: {
  workspaceId: string;
  focusRequest?: number;
  onOpen: (path: string, line: number, column: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { input.current?.focus(); input.current?.select(); }, [focusRequest]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Requests['search']['output']>({
    matches: [],
    truncated: false,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      setBusy(true);
      setError('');
      void api
        .request('search', { workspaceId, query })
        .then(
          (value) => {
            if (!stale) setResults(value);
          },
          (cause) => {
            if (!stale) setError(errorText(cause));
          },
        )
        .finally(() => {
          if (!stale) setBusy(false);
        });
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [workspaceId, query]);
  return (
    <section className="search-panel">
      <div className="file-filter">
        <Search size={13} />
        <input
          ref={input}
          aria-label="Search project contents"
          placeholder="Search in files…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <p className="search-summary">
        {error ||
          (busy
            ? 'Searching…'
            : query
              ? `${results.matches.length}${results.truncated ? '+' : ''} matches`
              : 'Search saved project files.')}
      </p>
      <div className="search-results">
        {results.matches.map((match, i) => (
          <button
            key={`${match.path}:${match.line}:${i}`}
            title={match.path}
            onClick={() => onOpen(match.path, match.line, match.column)}
          >
            <strong>
              {match.path.split('/').pop()}
              <span>{match.line}</span>
            </strong>
            <small>{match.text.trim()}</small>
          </button>
        ))}
      </div>
      {results.truncated && (
        <p className="search-summary">
          Results are limited. Narrow your search.
        </p>
      )}
    </section>
  );
}
