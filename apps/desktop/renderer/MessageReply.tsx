import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Reply, X } from 'lucide-react';
import type { ConversationSource, ConversationSourceResult } from '@lucidity/shared';
import type { Message } from '../src/protocol';
import { api, errorText } from './api';
import { MessageImages } from './MessageImages';
import { Modal } from './ui';
import './messageReply.css';

export function MessageReply({ workspaceId, message, text, disabled, available, onChange, onClose, onSend }: {
  workspaceId: string; message: Message; text: string; disabled: boolean; available: boolean;
  onChange: (text: string) => void; onClose: () => void;
  onSend: (text: string, source: ConversationSource) => Promise<void>;
}) {
  const [source, setSource] = useState<ConversationSource>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let stale = false;
    setSource(undefined); setError('');
    if (!available) { setError('Update Lucidity on your computer to reply to earlier messages.'); return; }
    void api.request('messageSource', { workspaceId, messageId: message.id }).then(result => {
      if (stale) return;
      if (result.status === 'available') setSource(result.source);
      else setError(result.message);
    }).catch(cause => { if (!stale) setError(errorText(cause)); });
    return () => { stale = true; };
  }, [workspaceId, message.id, retry, available]);
  useEffect(() => { input.current?.focus(); }, []);
  function close() {
    input.current?.closest('article')?.querySelector<HTMLButtonElement>('[aria-label="Reply to this message"]')?.focus();
    onClose();
  }
  async function send() {
    if (!source || disabled || sending.current || !text.trim()) return;
    sending.current = true; setPending(true); setError('');
    try { await onSend(text, source); }
    catch (cause) { setError(errorText(cause)); }
    finally { sending.current = false; setPending(false); }
  }
  return <form className="inline-reply" aria-label="Reply to message" aria-busy={pending}
    onSubmit={event => { event.preventDefault(); void send(); }}
    onKeyDown={event => { if (event.key === 'Escape' && !pending) { event.preventDefault(); event.stopPropagation(); close(); } }}>
    <div className="inline-reply-heading"><Reply size={14} aria-hidden="true" /><span>Reply to {message.role === 'user' ? 'your message' : 'agent'}</span>
      <button type="button" aria-label="Close reply" title="Close reply (Esc)" disabled={pending} onClick={close}><X size={14} /></button>
    </div>
    {!!message.images?.length && <MessageImages workspaceId={workspaceId} images={message.images} thumbnails />}
    <textarea ref={input} aria-label="Reply message" placeholder="Reply to this message…" value={text} maxLength={8000}
      rows={2} disabled={pending} onChange={event => onChange(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
      }} />
    <div className="inline-reply-footer">
      {error ? <span className="inline-reply-error" role="alert">{error} {!source && available && <button type="button" onClick={() => setRetry(value => value + 1)}>Try again</button>}</span>
        : <span>{pending ? 'Sending…' : source ? 'Continues at the end of this conversation' : 'Loading original message…'}</span>}
      <button type="submit" className="inline-reply-send" aria-label="Send reply" title="Send reply" disabled={disabled || pending || !source || !text.trim()}><ArrowUp size={16} /></button>
    </div>
  </form>;
}

export function MessageReference({ workspaceId, source }: { workspaceId: string; source: ConversationSource }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ConversationSourceResult>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let stale = false;
    setResult(undefined); setError('');
    void api.request('messageSource', { workspaceId, source }).then(value => { if (!stale) setResult(value); })
      .catch(cause => { if (!stale) setError(errorText(cause)); });
    return () => { stale = true; };
  }, [open, workspaceId, source]);
  return <>
    <button className="message-reference" onClick={() => setOpen(true)}><Reply size={13} aria-hidden="true" />Reply to earlier message</button>
    {open && <Modal title="Original message" onClose={() => setOpen(false)}>
      {result?.status === 'available' ? <div className="message-reference-text">{result.text}</div> : <p role="status">{error || (result ? result.message : 'Loading original message…')}</p>}
    </Modal>}
  </>;
}
