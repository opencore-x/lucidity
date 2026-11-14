import { useEffect, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { activityRecoveryView, type ConversationOverviewState } from '@lucidity/shared';
import type { Workspace } from '../src/protocol';
import { api } from './api';
import { InlineNotice } from './InlineNotice';

export function ActivityPanel({ workspace, enabled = true, onReady }: { workspace: Workspace; enabled?: boolean; onReady?: () => void }) {
  const [state, setState] = useState<ConversationOverviewState>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useRef(false);
  const lastReply = [...workspace.messages].reverse().find(message => message.role === 'assistant' && !message.live);
  useEffect(() => {
    if (!enabled) return;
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
        const delay = activityRecoveryView(next).refreshAfter;
        if (delay !== false) timer = setTimeout(refresh, delay);
      } catch { if (!stale) setError('Couldn’t read Activity. Check your computer connection.'); }
      finally { inFlight = false; if (!stale) setLoading(false); }
    };
    void refresh();
    const visible = () => { if (!document.hidden) { clearTimeout(timer); void refresh(); } };
    document.addEventListener('visibilitychange', visible);
    return () => { stale = true; clearTimeout(timer); document.removeEventListener('visibilitychange', visible); };
  }, [workspace.id, workspace.hasActiveTurn, workspace.canSend, lastReply?.id, lastReply?.text, attempt, enabled]);
  const overview = state?.overview;
  useEffect(() => { if (overview) onReady?.(); }, [overview, onReady]);
  const recovery = activityRecoveryView(state);
  const notice = error || recovery.notice;
  const busy = loading || state?.status === 'updating';
  const panel = useRef<HTMLElement>(null);
  const noticeOverlay = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = noticeOverlay.current;
    if (!element) {
      panel.current?.style.removeProperty('--activity-notice-height');
      return;
    }
    const measure = () => panel.current?.style.setProperty('--activity-notice-height', `${element.getBoundingClientRect().height + 28}px`);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [notice]);
  return <section ref={panel} className="activity-panel" aria-label="Conversation activity">
    <div className="activity-content">
    {!notice && busy && <div className="activity-status" role="status">{overview ? 'Updating…' : 'Creating…'}</div>}
    {!overview && !busy && !notice && <p className="activity-empty">Your conversation summary will appear after the first reply.</p>}
    {overview && <><h2>{overview.title}</h2><ActivitySummary text={overview.summary} />
      <div className="activity-topics">{[...overview.topics].reverse().map((topic, index) => <details key={topic.id ?? topic.title} open={index === 0 ? true : undefined}>
        <summary>{topic.title}{index === 0 && <small>Latest</small>}</summary>
        <p>{topic.summary}</p>
        {!!topic.decisions.length && <ul>{topic.decisions.map((decision, i) => {
          const complete = !!topic.decisionCompletionSources?.[i]?.length;
          return <li key={`${i}:${decision}`} className={complete ? 'activity-item-complete' : undefined}>
            {complete && <span className="activity-complete-mark" role="img" aria-label="Reported complete" title="Reported complete in this conversation"><Check size={14} aria-hidden="true" /></span>}
            {decision}
          </li>;
        })}</ul>}
      </details>)}</div>
    </>}
    </div>
    {notice && <div ref={noticeOverlay} className="activity-notice-overlay"><InlineNotice className="activity-notice" text={notice} actions={(error || recovery.canRetry) ? <button disabled={loading}
      onClick={() => { retry.current = !error; setAttempt(value => value + 1); }}>Try again</button> : undefined} /></div>}
  </section>;
}

function ActivitySummary({ text }: { text: string }) {
  const id = useId();
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const element = paragraph.current;
    if (!element) return;
    const measure = () => setOverflow(element.scrollHeight > Number.parseFloat(getComputedStyle(element).lineHeight) * 2 + 1);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [text]);
  return <div className="activity-summary">
    <p ref={paragraph} id={id} className={expanded ? '' : 'is-collapsed'}>{text}</p>
    {overflow && <button className="activity-read-more" aria-expanded={expanded} aria-controls={id}
      onClick={() => setExpanded(value => !value)}>{expanded ? 'Read less' : 'Read more'}</button>}
  </div>;
}
