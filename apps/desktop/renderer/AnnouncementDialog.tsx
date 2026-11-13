import { useEffect, useRef, useState } from 'react';
import type { Workspace } from '../src/protocol';
import { api, errorText } from './api';
import { Modal } from './ui';
import { repositoryName, worktreeName } from './RepositorySidebar';

const recoveryMessage = 'You were interrupted. Check the current files, Git history and relevant external receipts to see what already completed. Preserve existing work, avoid repeating completed actions, and resume the unfinished task. If an external action has an uncertain outcome, verify it before repeating it. This message grants no new permissions.';
type Result = { requestId?: string; error?: string };

export function AnnouncementDialog({ open, workspaces, onClose }: {
  open: boolean; workspaces: Workspace[]; onClose: () => void;
}) {
  const [targets, setTargets] = useState<Workspace[]>([]);
  const [unavailable, setUnavailable] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<Record<string, Result>>({});
  const sending = useRef(false);
  const latest = useRef(workspaces);
  latest.current = workspaces;
  const input = useRef<HTMLTextAreaElement>(null);
  const attempted = Object.keys(results).length > 0;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true); setError('');
    void api.request('announcementTargets', { workspaceIds: latest.current.filter(w => w.opened !== false && !w.preparing).map(w => w.id) })
      .then(value => {
        if (cancelled) return;
        setTargets(value.workspaces); setUnavailable(value.errors);
        setSelected(current => new Set([...current].filter(id => value.workspaces.some(w => w.id === id && w.canSend) && !value.errors[id])));
      }).catch(cause => { if (!cancelled) setError(errorText(cause)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open]);

  const rows = targets.map(target => workspaces.find(w => w.id === target.id) ?? { ...target, canSend: false });
  const eligible = rows.filter(w => w.canSend && !unavailable[w.id]);
  const recipients = eligible.filter(w => selected.has(w.id));
  function choose(kind: 'interrupted' | 'active' | 'all') {
    setSelected(new Set(eligible.filter(w => kind === 'all' || (kind === 'interrupted' ? !!w.reviewRequestId : w.hasActiveTurn)).map(w => w.id)));
  }
  async function send() {
    if (sending.current || attempted || !recipients.length || !text.trim()) return;
    sending.current = true; setBusy(true);
    const chosen = [...recipients];
    setResults(Object.fromEntries(chosen.map(w => [w.id, {}])));
    // Limit simultaneous preflight reads; each conversation keeps its own delivery receipt.
    for (let offset = 0; offset < chosen.length; offset += 4) {
      await Promise.all(chosen.slice(offset, offset + 4).map(async workspace => {
        try {
          const result = await api.request('sendAnnouncement', { workspaceId: workspace.id, text });
          setResults(current => ({ ...current, [workspace.id]: result }));
        } catch (cause) {
          setResults(current => ({ ...current, [workspace.id]: { error: `${errorText(cause)} Check this conversation before sending again.` } }));
        }
      }));
    }
    sending.current = false; setBusy(false);
  }
  function delivery(workspace: Workspace, result: Result) {
    if (result.error) return result.error;
    if (!result.requestId) return 'Sending…';
    const message = workspace.messages.find(m => m.id === `${result.requestId}:user`);
    if (message?.delivery) return message.delivery.label;
    const queued = workspace.queue.find(q => q.id === result.requestId);
    if (queued) return queued.pending ? 'Awaiting confirmation…' : 'Queued';
    return message ? 'Received by computer' : 'Saved for delivery';
  }

  if (!open) return null;
  return <Modal title="Announce to agents" onClose={onClose} className="announcement-modal" initialFocus={input}>
    <p className="announcement-hint">Send the same message to selected conversations on this computer. Busy agents receive it in their queue.</p>
    <form onSubmit={event => { event.preventDefault(); void send(); }}>
      <label className="announcement-message">Message
        <textarea ref={input} rows={4} maxLength={6000} value={text} disabled={busy || attempted}
          placeholder="What should the agents know?" onChange={event => setText(event.target.value)} />
      </label>
      <div className="announcement-tools">
        <button type="button" className="quiet-button" disabled={loading || busy || attempted || !eligible.some(w => w.reviewRequestId)}
          onClick={() => { setText(recoveryMessage); choose('interrupted'); }}>Resume interrupted work</button>
        <span className="spacer" />
        <button type="button" className="text-button" disabled={loading || busy || attempted} onClick={() => choose('active')}>Active</button>
        <button type="button" className="text-button" disabled={loading || busy || attempted} onClick={() => choose('all')}>All</button>
        <button type="button" className="text-button" disabled={loading || busy || attempted} onClick={() => setSelected(new Set())}>None</button>
      </div>
      {loading ? <p role="status">Checking conversations…</p> : error ? <p role="alert">{error}</p> : !rows.length ?
        <p role="status">No started conversations in your open repositories.</p> : <div className="announcement-recipients" aria-label="Recipients">
        {rows.map(workspace => <label key={workspace.id} className="announcement-recipient">
          <input type="checkbox" checked={selected.has(workspace.id)} disabled={busy || attempted || !workspace.canSend || !!unavailable[workspace.id]}
            onChange={event => setSelected(current => { const next = new Set(current); if (event.target.checked) next.add(workspace.id); else next.delete(workspace.id); return next; })} />
          <span><strong>{repositoryName(workspace)} / {worktreeName(workspace)}</strong>
            <small>{workspace.provider === 'claude' ? 'Claude' : 'Codex'} · {workspace.reviewRequestId ? 'Interrupted' : workspace.hasActiveTurn ? 'Active' : 'Idle'}</small>
            {results[workspace.id] ? <small role="status">{delivery(workspace, results[workspace.id])}</small> :
              (unavailable[workspace.id] || !workspace.canSend) && <small>{unavailable[workspace.id] || workspace.composerNotice || 'Unavailable'}</small>}
          </span>
        </label>)}
      </div>}
      <div className="announcement-footer">
        <span>{attempted ? `${Object.keys(results).length} recipients` : `${recipients.length} selected`}</span>
        <span className="spacer" />
        {attempted ? <button type="button" className="quiet-button" disabled={busy} onClick={() => { setResults({}); setSelected(new Set()); setText(''); input.current?.focus(); }}>New announcement</button> :
          <button className="quiet-button" type="submit" disabled={loading || !!error || busy || !recipients.length || !text.trim() || /^[!/]/.test(text.trim())}>Send to {recipients.length} {recipients.length === 1 ? 'agent' : 'agents'}</button>}
      </div>
    </form>
  </Modal>;
}
