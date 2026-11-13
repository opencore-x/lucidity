import { useEffect, useRef, useState } from 'react';
import type { ConversationOverviewState, ConversationSource, ConversationSourceResult } from '@lucidity/shared';
import type { Workspace } from '../src/protocol';
import { api, errorText } from './api';
import { Modal } from './ui';

export function ActivityPanel({ workspace }: { workspace: Workspace }) {
  const [state, setState] = useState<ConversationOverviewState>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sources, setSources] = useState<ConversationSource[]>();
  const retry = useRef(false);
  const lastReply = [...workspace.messages].reverse().find(message => message.role === 'assistant' && !message.live);
  useEffect(() => {
    let stale = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      setLoading(true);
      try {
        const retryGeneration = retry.current; retry.current = false;
        const next = await api.request('conversationOverview', { workspaceId: workspace.id, retry: retryGeneration });
        if (stale) return;
        setState(next); setError('');
        if (next.status === 'updating') timer = setTimeout(refresh, 3000);
      } catch (cause) { if (!stale) setError(errorText(cause)); }
      finally { inFlight = false; if (!stale) setLoading(false); }
    };
    void refresh();
    const visible = () => { if (!document.hidden) { clearTimeout(timer); void refresh(); } };
    document.addEventListener('visibilitychange', visible);
    return () => { stale = true; clearTimeout(timer); document.removeEventListener('visibilitychange', visible); };
  }, [workspace.id, workspace.hasActiveTurn, workspace.canSend, lastReply?.id, lastReply?.text, attempt]);
  const overview = state?.overview;
  const notice = error || (state?.status === 'error' ? 'Couldn’t update the summary. Try again when your AI provider is available.' : '');
  const busy = loading || state?.status === 'updating';
  return <section className="activity-panel" aria-label="Conversation activity">
    <div className="activity-caption"><span>Activity</span><span role="status">{!notice && busy ? overview ? 'Updating…' : 'Creating…' : overview ? new Date(overview.updatedAt).toLocaleDateString() : ''}</span></div>
    {notice && <div className="activity-notice" role="status"><p>{notice}</p><button className="quiet-button" disabled={loading}
      onClick={() => { retry.current = true; setAttempt(value => value + 1); }}>Try again</button></div>}
    {!overview && !busy && !notice && <p className="activity-empty">Your conversation summary will appear after the first reply.</p>}
    {overview && <><h2>{overview.title}</h2><p className="activity-summary">{overview.summary}</p>
      {!overview.sourceVersion && <p className="activity-caption">Original message links will appear when the summary updates.</p>}
      <div className="activity-topics">{[...overview.topics].reverse().map((topic, index) => <details key={topic.id ?? topic.title} open={index === 0 ? true : undefined}>
        <summary>{topic.title}{index === 0 && <small>Latest</small>}</summary>
        <p>{topic.summary}</p>
        {!!topic.sources?.length && <button className="activity-source" onClick={() => setSources(topic.sources)}>Read original messages</button>}
        {!!topic.decisions.length && <ul>{topic.decisions.map((decision, i) => <li key={`${i}:${decision}`}>
          {topic.decisionSources?.[i]?.length ? <button className="activity-source" onClick={() => setSources(topic.decisionSources![i])}>{decision}</button> : decision}
        </li>)}</ul>}
      </details>)}</div>
    </>}
    {sources && <ActivitySources key={JSON.stringify(sources)} workspaceId={workspace.id} sources={sources} onClose={() => setSources(undefined)} />}
  </section>;
}

function ActivitySources({ workspaceId, sources, onClose }: { workspaceId: string; sources: ConversationSource[]; onClose: () => void }) {
  const [results, setResults] = useState<ConversationSourceResult[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let stale = false;
    void Promise.all(sources.map(source => api.request('overviewSource', { workspaceId, source })))
      .then(value => { if (!stale) setResults(value); }, cause => { if (!stale) setError(errorText(cause)); });
    return () => { stale = true; };
  }, [workspaceId, sources]);
  return <Modal title="Original messages" onClose={onClose} className="activity-source-modal">
    {!results && <p role="status">{error || 'Loading original messages…'}</p>}
    {results?.map((result, index) => <article key={index}>{result.status === 'available' ? <>
      <strong>{result.role === 'user' ? 'You' : 'Assistant'}</strong><p>{result.text}</p>
    </> : <p role="status">{result.message}</p>}</article>)}
  </Modal>;
}
