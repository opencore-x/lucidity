import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, CircleAlert, Clock3, LockKeyhole, Sparkles } from 'lucide-react';
import type { Comment, MessageWithAuthor, Project } from '@lucidity/shared';
import { api, errorText } from './api';
import { Modal } from './ui';
import { ChatFollowup, ChatRouting } from './ChatLucidActions';
import { TaskDetail } from './Tasks';

export function ChatLucidStatus({ message, myId, accountId, onCode, onOpen, onRefresh }: { message: MessageWithAuthor; myId?: string; accountId: string; onCode: () => void; onOpen: (id: string) => Promise<void>; onRefresh: () => void }) {
  const run = message.lucidInvocation!;
  const [followup, setFollowup] = useState(false), [routing, setRouting] = useState(false);
  const [open, setOpen] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  if (run.invokerId !== myId) return null;
  const sourceId = run.source.kind === 'message' ? run.source.messageId : run.source.commentId;
  const isReply = message.id === (run.sharedReplyId ?? run.replyId);
  const title = { queued: 'Lucid is waiting', running: 'Lucid is working', completed: run.hasPrivateReply ? 'Private reply ready' : 'Lucid finished', stopped: 'Lucid stopped', failed: 'Lucid couldn’t reply', invalidated: 'Lucid couldn’t continue' }[run.status];
  const privateReady = run.status === 'completed' && run.hasPrivateReply;
  const StatusIcon = privateReady ? LockKeyhole : ['failed', 'invalidated'].includes(run.status) ? CircleAlert : run.status === 'completed' ? Check : run.status === 'queued' ? Clock3 : Sparkles;
  return <div className={`chat-lucid-status${isReply ? ' chat-lucid-reference' : ''}`}>
    {!isReply && <div className="chat-lucid-heading"><StatusIcon size={15} aria-hidden="true" /><div><strong>{title}</strong>
      <p>{privateReady ? 'Only you can see this reply' : run.detail || 'Lucid'}</p></div></div>}
    <div className="chat-lucid-actions">{['queued', 'running'].includes(run.status) && <button disabled={busy} onClick={() => { if (busy) return; setBusy(true); setError(''); void api.request('chatStopLucid', { id: run.id }).then(onRefresh).catch(cause => setError(errorText(cause))).finally(() => setBusy(false)); }}>{busy ? 'Stopping…' : run.status === 'queued' ? 'Cancel request' : 'Stop Lucid'}</button>}
      {run.hasPrivateReply && <button className="chat-private-reply" aria-label="View private reply" onClick={() => setOpen(true)}>View reply<ArrowUpRight size={13} aria-hidden="true" /></button>}
      {isReply ? <button onClick={() => void onOpen(sourceId)}>View request</button> : run.status === 'completed' && !run.hasPrivateReply && !run.hasFollowup && (!run.routingState || run.routingState === 'general') && <button onClick={() => void onOpen(run.replyId)}>View reply</button>}
    {run.hasFollowup && <button onClick={() => setFollowup(true)}>Private follow-up</button>}
    {run.routingState && run.routingState !== 'general' && <button onClick={() => setRouting(true)}>Repository and worktree</button>}
    </div>
    {followup && <ChatFollowup id={run.id} myId={myId!} accountId={accountId} onClose={() => setFollowup(false)} />}
    {routing && <ChatRouting id={run.id} myId={myId!} onCode={onCode} onClose={() => setRouting(false)} />}
    {error && <p role="alert">{error}</p>}
    {open && <PrivateReply id={run.id} onClose={() => setOpen(false)} onRefresh={onRefresh} />}
  </div>;
}
function PrivateReply({ id, onClose, onRefresh }: { id: string; onClose: () => void; onRefresh: () => void }) {
  const [response, setResponse] = useState<string>(), [draft, setDraft] = useState(''), [editing, setEditing] = useState(false);
  const [error, setError] = useState(''), [actionError, setActionError] = useState(''), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  const lock = useRef(false);
  useEffect(() => { let live = true; setError(''); void api.request('chatPrivateReply', { id }).then(value => { if (live) { setResponse(value.response ?? 'No private reply is available yet.'); setDraft(value.response ?? ''); } }).catch(cause => { if (live) setError(errorText(cause)); }); return () => { live = false; }; }, [id, revision]);
  return <Modal title="Private reply" onClose={onClose} className="chat-dialog"><p className="chat-muted">Only you can see this reply. It is not part of the shared conversation.</p>
    {error ? <div role="alert">{error}<button onClick={() => setRevision(value => value + 1)}>Try again</button></div> : response === undefined ? <p role="status">Loading private reply…</p> : editing ? <label className="chat-share-label">Review what you share<textarea aria-label="Reply to share" value={draft} onChange={event => setDraft(event.target.value)} /></label> : <p className="chat-reference-text">{response}</p>}
    {actionError && <p role="alert">{actionError}</p>}
    {editing ? <><p>This will post the edited text to everyone in this conversation.</p><button disabled={busy || !draft.trim()} onClick={() => { if (lock.current) return; lock.current = true; setBusy(true); setActionError(''); void api.request('chatShareReply', { id, content: draft }).then(() => { onRefresh(); onClose(); }).catch(cause => setActionError(errorText(cause))).finally(() => { lock.current = false; setBusy(false); }); }}>Post to conversation</button><button disabled={busy} onClick={() => setEditing(false)}>Keep private</button></>
      : response !== undefined && !error && draft && <button onClick={() => setEditing(true)}>Review & share…</button>}
  </Modal>;
}
export function ChatTask({ accountId, message, onClose }: { accountId: string; message: MessageWithAuthor; onClose: () => void }) {
  const [comment, setComment] = useState<Comment>();
  const [projects, setProjects] = useState<Project[]>(), [error, setError] = useState(''), [selected, setSelected] = useState(message.taskId!);
  useEffect(() => { let live = true; void Promise.all([api.request('taskProjects', undefined), message.commentId ? api.request('taskComments', { id: message.taskId! }) : Promise.resolve([])]).then(([value, comments]) => { if (live) { setProjects(value); setComment(comments.find(row => row.id === message.commentId)); } }).catch(cause => { if (live) setError(errorText(cause)); }); return () => { live = false; }; }, []);
  return <Modal title={message.commentId ? 'Task & comments' : 'Task'} onClose={onClose} className="chat-task-dialog">{message.commentId && projects && <section className="chat-focused-comment"><h3>Referenced comment</h3>{comment ? <><p className="chat-muted">{comment.authorName ?? 'Author'}</p><p className="chat-reference-text">{comment.content}</p></> : <p>This comment is no longer available.</p>}</section>}{error ? <p role="alert">{error}</p> : projects ? <TaskDetail key={selected} accountId={accountId} id={selected} projects={projects} onClose={onClose} onChange={() => {}} onSelect={setSelected} /> : <p role="status">Loading task…</p>}</Modal>;
}
