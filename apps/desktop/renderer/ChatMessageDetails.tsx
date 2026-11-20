import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CircleAlert, Clock3, LockKeyhole, Share2 } from 'lucide-react';
import type { MessageWithAuthor } from '@lucidity/shared';
import { api, errorText } from './api';
import { ChatFollowup, ChatRouting } from './ChatLucidActions';
import { TaskDetail } from './Tasks';
import { ThinkingOrb } from './ThinkingOrb';
import { lucidChatStatus } from '../src/lucidChatStatus';

export function ChatLucidStatus({ message, myId, accountId, active, recipient, onCode, onLayout, onRefresh }: { message: MessageWithAuthor; myId?: string; accountId: string; active: boolean; recipient: string; onCode: () => void; onLayout: () => void; onRefresh: () => void }) {
  const run = message.lucidInvocation!;
  const [followup, setFollowup] = useState(false), [routing, setRouting] = useState(false);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  if (run.invokerId !== myId || message.id === (run.sharedReplyId ?? run.replyId)) return null;
  const failed = run.status === 'failed' || run.status === 'invalidated';
  const pending = run.status === 'queued' || run.status === 'running';
  const status = lucidChatStatus(run);
  const needsRepository = run.routingState === 'needs_consent' || run.routingState === 'needs_repository';
  return <>
    {run.status === 'completed' && run.hasPrivateReply && !run.sharedReplyId &&
      <PrivateReply key={`${accountId}:${run.id}`} id={run.id} myId={myId!} active={active} recipient={recipient} onLayout={onLayout} onRefresh={onRefresh} />}
    {(status || run.hasFollowup || needsRepository || run.routingState === 'code' || error) && <div className="chat-lucid-status">
      {status && <div className={`chat-lucid-feedback ${failed ? 'failed' : ''}`} role={failed ? 'alert' : 'status'}>
        {status.working ? <ThinkingOrb size={20} paused={!active} /> : failed ? <CircleAlert size={14} aria-hidden="true" /> : <Clock3 size={14} aria-hidden="true" />}
        <span>{status.text}</span>
      </div>}
      {(pending || run.hasFollowup || needsRepository || run.routingState === 'code') && <div className="chat-lucid-actions">
        {run.hasFollowup && <button onClick={() => setFollowup(true)}>Private follow-up</button>}
        {needsRepository && <button onClick={() => setRouting(true)}>Choose repository</button>}
        {run.routingState === 'code' && <button onClick={() => setRouting(true)}>View Code</button>}
        {pending && <button className="chat-lucid-stop" disabled={busy} onClick={() => { if (busy) return; setBusy(true); setError(''); void api.request('chatStopLucid', { id: run.id }).then(onRefresh).catch(cause => setError(errorText(cause))).finally(() => setBusy(false)); }}>Stop Lucid</button>}
      </div>}
      {error && <p className="chat-error" role="alert">{error}</p>}
    </div>}
    {followup && <ChatFollowup id={run.id} myId={myId!} accountId={accountId} onClose={() => setFollowup(false)} />}
    {routing && <ChatRouting id={run.id} myId={myId!} onCode={onCode} onClose={() => setRouting(false)} />}
  </>;
}
function PrivateReply({ id, myId, active, recipient, onLayout, onRefresh }: { id: string; myId: string; active: boolean; recipient: string; onLayout: () => void; onRefresh: () => void }) {
  const [response, setResponse] = useState<string>(), [shared, setShared] = useState(false);
  const [error, setError] = useState(''), [actionError, setActionError] = useState(''), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  const lock = useRef(false), mounted = useRef(true);
  useLayoutEffect(onLayout, [response, error, actionError, shared, onLayout]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setError('');
    void api.request('chatPrivateReply', { id }).then(value => {
      if (!live) return;
      if (value.invocation.invokerId !== myId || value.invocation.id !== id) throw Error('This reply is private to its requester.');
      if (value.invocation.status !== 'completed' || !value.response) throw Error('This reply is unavailable. Try again.');
      setResponse(value.response); setShared(!!value.invocation.sharedReplyId);
    }).catch(cause => { if (live) setError(errorText(cause)); });
    return () => { live = false; };
  }, [id, myId, active, revision]);
  const share = async () => {
    if (lock.current || shared || !response) return;
    lock.current = true; setBusy(true); setActionError('');
    try {
      const value = await api.request('chatShareReply', { id, content: response });
      if (!mounted.current) return;
      if (!value.invocation.sharedReplyId) throw Error('The reply could not be shared. Try again.');
      setShared(true); onRefresh();
    } catch (cause) { if (mounted.current) setActionError(errorText(cause)); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  };
  if (!response && !error) return null;
  return <article className="chat-private-reply" aria-label="Lucid private reply">
    <div className="chat-message-meta"><strong>Lucid</strong><small><LockKeyhole size={11} aria-hidden="true" />Private to you</small></div>
    {error ? <div className="chat-error" role="alert">{error}<button onClick={() => setRevision(value => value + 1)}>Retry reply</button></div> : <p className="chat-private-content">{response}</p>}
    {actionError && <p className="chat-error" role="alert">{actionError}</p>}
    {response && !error && <div className="chat-private-actions">{shared ? <small>Shared</small> : <button disabled={busy} onClick={() => void share()} title={`Share this reply with ${recipient}`}><Share2 size={13} aria-hidden="true" />Share reply</button>}</div>}
  </article>;
}
export function ChatTask({ accountId, message, onClose }: { accountId: string; message: MessageWithAuthor; onClose: () => void }) {
  const [selected, setSelected] = useState(message.taskId!);
  useLayoutEffect(() => { setSelected(message.taskId!); }, [message]);
  return <div className="chat-task-panel" onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <TaskDetail key={selected} accountId={accountId} id={selected} referencedCommentId={selected === message.taskId ? message.commentId ?? undefined : undefined} onClose={onClose} onChange={() => {}} onSelect={setSelected} />
  </div>;
}
