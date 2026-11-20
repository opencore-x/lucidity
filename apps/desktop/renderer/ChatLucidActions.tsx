import { useEffect, useRef, useState } from 'react';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { SaveLucidFollowupSchema, LucidSourceSchema, FollowupConditionSchema, ROUTING_CONSENT_DISCLOSURE, type RepositoryRun } from '@lucidity/shared';
import type { ChatRequests } from '../src/chatService';
import { api, errorText } from './api';
import { Modal } from './ui';
import { useDraft } from './personalDrafts';

function useCommand() {
  const command = useRef({ key: '', id: '' });
  return (input: unknown) => { const key = JSON.stringify(input); if (command.current.key !== key) command.current = { key, id: uuidv7() }; return command.current.id; };
}
const draftSchema = z.object({ revision: z.number(), source: LucidSourceSchema.nullable(), kind: z.enum(['reminder', 'draft']), text: z.string(), condition: FollowupConditionSchema.nullable(), localDate: z.string(), localTime: z.string(), timeZone: z.string() });
type FollowupDetails = ChatRequests['chatFollowup']['output'];
export function ChatFollowup({ id, accountId, myId, onClose }: { id: string; accountId: string; myId: string; onClose: () => void }) {
  const [data, setData] = useState<FollowupDetails>(), [error, setError] = useState(''), [revision, refresh] = useState(0);
  useEffect(() => { let live = true; setError(''); void api.request('chatFollowup', { id }).then(value => {
    if (value.followup.invokerId !== myId) throw Error('This follow-up is private to its requester.');
    if (live) setData(value);
  }).catch(cause => { if (live) setError(errorText(cause)); }); return () => { live = false; }; }, [id, revision, myId]);
  return <Modal title="Private follow-up" onClose={onClose} className="chat-dialog">
    {error && <div role="alert">{error}<button onClick={() => refresh(value => value + 1)}>Try again</button></div>}
    {!data && !error && <p role="status">Loading follow-up…</p>}
    {data && !error && <FollowupEditor id={id} accountId={accountId} data={data} onSaved={setData} />}
  </Modal>;
}
function FollowupEditor({ id, accountId, data, onSaved }: { id: string; accountId: string; data: FollowupDetails; onSaved: (value: FollowupDetails) => void }) {
  const row = data.followup, zone = row.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parts = row.scheduledAt ? new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(row.scheduledAt)) : [];
  const part = (key: string) => parts.find(value => value.type === key)?.value ?? '';
  const initial = { revision: row.revision, source: row.source, kind: row.kind, text: row.text ?? '', condition: row.condition,
    localDate: parts.length ? `${part('year')}-${part('month')}-${part('day')}` : '', localTime: parts.length ? `${part('hour')}:${part('minute')}` : '', timeZone: zone };
  const [draft, setDraft, storageError, clear] = useDraft(`${accountId}:chat-followup:${id}`, initial, draftSchema.parse);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const lock = useRef(false), commandId = useCommand();
  const perform = async (action: () => Promise<FollowupDetails>) => {
    if (lock.current) return; lock.current = true; setBusy(true); setError('');
    try { const value = await action(); clear({ ...draft, revision: value.followup.revision }); onSaved(value); setNotice('Saved privately.'); }
    catch (cause) { setError(errorText(cause)); } finally { lock.current = false; setBusy(false); }
  };
  const sourceKey = (source: z.infer<typeof LucidSourceSchema> | null) => source?.kind === 'message' ? source.messageId : source?.commentId ?? '';
  const conditionKey = draft.condition?.kind === 'reply' ? `reply:${draft.condition.userId}` : draft.condition?.kind ?? '';
  return <form className="chat-report" onSubmit={event => { event.preventDefault(); const input = { ...draft, commandId: commandId(draft) }; const parsed = SaveLucidFollowupSchema.safeParse(input);
    if (!parsed.success) { setError('Choose the source, date, exact time and condition, and enter follow-up text.'); return; }
    void perform(() => api.request('chatSaveFollowup', { id, changes: parsed.data })); }}>
    <p>Only you can see this follow-up. Drafts are never sent automatically.</p><p>{row.detail}</p>
    {!data.deliveryEnabled && <p role="status">Reminder delivery is unavailable on the server. Saving does not guarantee delivery.</p>}
    <p className="chat-muted">Reminders use your existing account delivery settings. This window does not register a new notification destination.</p>
    {(error || storageError) && <p role="alert">{error || storageError}</p>}{notice && <p role="status">{notice}</p>}
    {draft.revision !== row.revision && <p role="alert">This follow-up changed. Reset your draft before saving.</p>}
    <fieldset disabled={busy || row.state === 'unavailable' || !data.references.length}>
      <label>Source<select value={sourceKey(draft.source)} onChange={event => setDraft({ ...draft, source: data.references.find(item => sourceKey(item.source) === event.target.value)?.source ?? null, condition: null })}><option value="">Choose source</option>{data.references.map(item => <option key={sourceKey(item.source)} value={sourceKey(item.source)}>{item.name}: {item.content.slice(0, 100)}</option>)}</select></label>
      <label>Follow-up type<select value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value as 'reminder' | 'draft' })}><option value="reminder">Reminder</option><option value="draft">Private draft</option></select></label>
      <label>Text<textarea value={draft.text} maxLength={4000} onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
      <label>Condition<select value={conditionKey} onChange={event => { const value = event.target.value; setDraft({ ...draft, condition: value.startsWith('reply:') ? { kind: 'reply', userId: value.slice(6) } : value === 'none' ? { kind: 'none' } : value === 'task_completed' && draft.source?.kind === 'comment' ? { kind: 'task_completed', taskId: draft.source.taskId } : null }); }}><option value="">Choose condition</option><option value="none">At the scheduled time</option>{[...new Map(data.references.map(item => [item.userId, item])).values()].map(item => <option key={item.userId} value={`reply:${item.userId}`}>When {item.name} replies</option>)}{draft.source?.kind === 'comment' && <option value="task_completed">When the task is completed</option>}</select></label>
      <label>Date<input type="date" value={draft.localDate} onChange={event => setDraft({ ...draft, localDate: event.target.value })} /></label><label>Time<input type="time" value={draft.localTime} onChange={event => setDraft({ ...draft, localTime: event.target.value })} /></label><label>Time zone<input value={draft.timeZone} onChange={event => setDraft({ ...draft, timeZone: event.target.value })} /></label>
      <button disabled={draft.revision !== row.revision}>Save private follow-up</button>
    </fieldset>
    <button type="button" disabled={busy} onClick={() => clear(initial)}>Reset draft</button>
    {(['cancel', 'resolve'] as const).map(action => <button key={action} type="button" disabled={busy || row.state === 'unavailable'} onClick={() => { const input = { id, revision: row.revision, action }; void perform(() => api.request('chatFollowupAction', { ...input, commandId: commandId(input) })); }}>{action === 'cancel' ? 'Cancel follow-up' : 'Mark resolved'}</button>)}
  </form>;
}

export function ChatRouting({ id, myId, onClose, onCode }: { id: string; myId: string; onClose: () => void; onCode: () => void }) {
  const [data, setData] = useState<ChatRequests['chatRouting']['output']>(), [consent, setConsent] = useState<boolean>();
  const [error, setError] = useState(''), [actionError, setActionError] = useState(''), [busy, setBusy] = useState(false), [revision, refresh] = useState(0);
  const lock = useRef(false), commandId = useCommand();
  useEffect(() => { let live = true; const load = () => { void Promise.all([api.request('chatRouting', { id }), api.request('chatRoutingConsent', undefined)]).then(([value, permission]) => {
    if (value.invocation.invokerId !== myId) throw Error('This request is private to its requester.');
    if (live) { setData(value); setConsent(permission.granted); setError(''); }
  }).catch(cause => { if (live) setError(errorText(cause)); }); }; load(); const timer = setInterval(load, 5000); return () => { live = false; clearInterval(timer); }; }, [id, myId, revision]);
  const act = async (action: () => Promise<unknown>) => { if (lock.current) return; lock.current = true; setBusy(true); setActionError(''); try { await action(); refresh(value => value + 1); } catch (cause) { setActionError(errorText(cause)); } finally { lock.current = false; setBusy(false); } };
  const change = (repositoryId?: string) => { const input = { id, revision: data!.routing!.revision, repositoryId }; return api.request('chatRoutingChange', { ...input, commandId: commandId(input) }); };
  const open = async (run: RepositoryRun) => {
    const connection = await api.request('connection', undefined);
    if (!connection.connected || connection.presence?.computer?.id !== data?.routing?.computerId) throw Error('Reconnect the computer that owns this worktree to open it.');
    const snapshot = await api.request('snapshot', undefined), workspace = snapshot.workspaces.find(row => row.repoId === run.repositoryId && row.workerId === run.workerId);
    if (!workspace) throw Error('This worktree is not in the current Code list. Open its repository in Code, then try again.');
    await api.request('activate', { workspaceId: workspace.id }); onClose(); onCode();
  };
  const routing = data?.routing, current = routing?.runs.at(-1), active = data && ['queued', 'running'].includes(data.invocation.status);
  return <Modal title="Repository and worktree" onClose={onClose} className="chat-dialog">
    {error && <div role="alert">{error}<button onClick={() => refresh(value => value + 1)}>Try again</button></div>}{actionError && <p role="alert">{actionError}</p>}
    {!data && !error && <p role="status">Loading request…</p>}
    {data && !error && <><p>{data.invocation.detail}</p>{active && <button disabled={busy} onClick={() => void act(() => api.request('chatStopLucid', { id }))}>Stop Lucid</button>}
      {routing?.runs.map(run => <div className="chat-context-row" key={run.runId}><span>{run.repositoryName} · {run.state}</span><button disabled={busy} onClick={() => void act(() => open(run))}>Open worktree</button></div>)}
      {active && routing && <section><h3>Choose repository</h3><p>Changing repositories stops the previous run and preserves its worktree. The new destination is verified before editing.</p>{routing.candidates.map(repo => <button key={repo.id} disabled={busy} onClick={() => void act(() => change(repo.id))}>{repo.name}</button>)}{!routing.candidates.length && <p>No available repositories. Add a repository on your computer, then retry.</p>}<button disabled={busy} onClick={() => void act(() => change())}>Retry selection</button></section>}
      {data.learning && routing && <section><h3>Saved repository choices</h3><p className="chat-muted">Private to you on this computer. Changing a saved choice leaves existing worktrees intact.</p>{data.learning.associations.map(item => <button key={`${item.scope}:${item.kind}`} disabled={busy} onClick={() => void act(() => api.request('chatRoutingAssociation', { id, revision: routing.revision, association: item, remove: true }))}>Forget {item.repositoryId} for {item.scope}</button>)}{current && data.learning.scopes.map(scope => <button key={scope} disabled={busy} onClick={() => void act(() => api.request('chatRoutingAssociation', { id, revision: routing.revision, association: { scope, kind: 'link', repositoryId: current.repositoryId } }))}>Use {current.repositoryName} for {scope}</button>)}</section>}
      <section><h3>{ROUTING_CONSENT_DISCLOSURE.title}</h3><p className="chat-muted">{ROUTING_CONSENT_DISCLOSURE.body}</p><button disabled={busy || consent === undefined} onClick={() => void act(async () => { await api.request('chatRoutingSetConsent', { granted: !consent }); if (!consent && routing?.state === 'needs_consent') await change(); })}>{consent ? 'Turn off repository routing' : 'Allow repository routing'}</button></section></>}
  </Modal>;
}
