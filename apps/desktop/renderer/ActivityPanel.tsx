import { WorktreePlan } from './WorktreePlan';
import { useEffect, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { activityRecoveryView, type ConversationOverviewState } from '@lucidity/shared';
import type { Workspace } from '../src/protocol';
import { api } from './api';
import { computerIssue, type WorkbenchNotices } from '../src/workbenchNotices';
import { activityOverviews } from './activityResources';

export function ActivityPanel({ workspace, enabled = true, onReady, notices }: { workspace: Workspace; enabled?: boolean; onReady?: () => void; notices: WorkbenchNotices }) {
  const key = `${workspace.id}:${workspace.conversationRevision ?? '0'}${workspace.planRevision ? `:plan-${workspace.planRevision}` : ''}`;
  const [state, setState] = useState<ConversationOverviewState | undefined>(() => activityOverviews.peek(key));
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useRef(false);
  useEffect(() => {
    if (!enabled) notices.pauseActivity(workspace.id);
    return () => notices.pauseActivity(workspace.id);
  }, [enabled, workspace.id, notices]);
  const lastReply = [...workspace.messages].reverse().find(message => message.role === 'assistant' && !message.live);
  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    let inFlight = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      if (document.hidden || inFlight) return;
      clearTimeout(timer);
      inFlight = true;
      setLoading(true);
      try {
        const retryGeneration = retry.current; retry.current = false;
        const next = await activityOverviews.load(key, async () => {
          const next = await api.request('conversationOverview', { workspaceId: workspace.id, retry: retryGeneration });
          const previous = activityOverviews.peek(key)?.overview;
          return !next.overview && previous && (next.status === 'updating' || next.status === 'error')
            ? { ...next, overview: previous } : next;
        });
        if (stale) return;
        failures = 0;
        setState(next); setError('');
        notices.resolve('activity-read', workspace.id);
        const delay = activityRecoveryView(next).refreshAfter;
        if (delay !== false) timer = setTimeout(refresh, delay);
      } catch (cause) {
        if (!stale) {
          if (computerIssue(cause)) notices.report(cause, workspace.id, { background: true });
          notices.condition('activity-read', workspace.id, 'read', 'Couldn’t read Activity. Retrying automatically.', undefined, true);
          setError('Couldn’t read Activity. Retrying automatically.');
          timer = setTimeout(refresh, Math.min(30_000, 2000 * 2 ** Math.min(failures++, 4)));
        }
      }
      finally { inFlight = false; if (!stale) setLoading(false); }
    };
    void refresh();
    const visible = () => { if (!document.hidden) { clearTimeout(timer); void refresh(); } };
    document.addEventListener('visibilitychange', visible);
    let connected = false;
    const unsubscribe = api.subscribe(event => {
      if (event.type !== 'connection') return;
      const next = event.connection.connected && !!event.connection.presence?.daemonConnected && event.connection.workReady !== false;
      if (next && !connected) visible();
      connected = next;
    });
    return () => { stale = true; clearTimeout(timer); unsubscribe(); document.removeEventListener('visibilitychange', visible); };
  }, [key, workspace.id, workspace.hasActiveTurn, workspace.canSend, lastReply?.id, lastReply?.text, attempt, enabled, notices]);
  const overview = state?.overview;
  useEffect(() => { if (overview || state?.plan) onReady?.(); }, [overview, state?.plan, onReady]);
  const recovery = activityRecoveryView(state);
  const notice = error || recovery.notice;
  const busy = loading || state?.status === 'updating';
  useEffect(() => {
    if (!enabled) return;
    if (error) notices.condition('activity-read', workspace.id, 'read', error,
      { label: 'Try again', disabled: loading, run: () => { retry.current = false; setAttempt(value => value + 1); } });
    if (recovery.notice) notices.condition('activity-update', workspace.id,
      `${state?.recovery?.id ?? 'update'}:${recovery.canRetry ? 'action' : 'waiting'}`, recovery.notice,
      recovery.canRetry ? { label: 'Try again', disabled: loading, run: () => { retry.current = true; setAttempt(value => value + 1); } } : undefined);
    else if (state && !error) notices.resolve('activity-update', workspace.id);
  }, [error, loading, recovery.notice, recovery.canRetry, state, workspace.id, enabled, notices]);
  return <section className="activity-panel" aria-label="Conversation activity">
    <div className="activity-content">
    {!overview && !notice && busy && <div className="activity-status" role="status">{loading ? 'Loading…' : 'Creating…'}</div>}
    {!overview && !state?.plan && !busy && !notice && <p className="activity-empty">Your coding agent updates Activity as the conversation develops.</p>}
    {overview && <><h2>{overview.title}</h2><ActivitySummary text={overview.summary} /></>}
    {state?.plan && <WorktreePlan key={`${workspace.id}:${workspace.conversationRevision ?? '0'}`} plan={state.plan} workspaceId={workspace.id} scopeKey={`${workspace.id}:${workspace.conversationRevision ?? '0'}`}
      writable={!!workspace.writable} onSaved={plan => { const next = { ...state, plan }; activityOverviews.set(key, next); setState(next); }} />}
    {overview && <>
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
