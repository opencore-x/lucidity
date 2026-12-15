import { useEffect, useRef, useState } from 'react';
import { Tag, X } from 'lucide-react';
import type { ConversationSource, ConversationSourceResult } from '@lucidity/shared';
import type { MessageImage } from '../src/protocol';
import { api, errorText } from './api';
import { messageReplyNotice, type MessageReplyAvailability } from '../src/messageReplyAvailability';
import { MessageImages } from './MessageImages';
import { Modal } from './ui';
import './messageTag.css';

/** Store the reference and image handles, never a copy of the original message. */
export interface MessageTag {
  id: string;
  offset?: number;
  messageId: string;
  label: string;
  images?: MessageImage[];
  source?: ConversationSource;
}

export function ComposerMessageTag({ workspaceId, tag, availability, disabled, onChange, onRemove }: {
  workspaceId: string; tag: MessageTag; availability: MessageReplyAvailability; disabled: boolean;
  onChange: (tag: MessageTag) => void; onRemove: () => void;
}) {
  const latest = useRef({ onChange, tag }); latest.current = { onChange, tag };
  const [failure, setFailure] = useState<{ id: string; message: string }>();
  const [retry, setRetry] = useState(0);
  const { id, messageId } = tag;
  const resolved = !!tag.source;
  useEffect(() => {
    setFailure(undefined);
    if (availability !== 'available' || resolved) return;
    let stale = false;
    void api.request('messageSource', { workspaceId, messageId }).then(result => {
      if (stale || latest.current.tag.id !== id) return;
      if (result.status === 'available') latest.current.onChange({ ...latest.current.tag, source: result.source });
      else setFailure({ id, message: result.message });
    }).catch(cause => { if (!stale) setFailure({ id, message: errorText(cause) }); });
    return () => { stale = true; };
  }, [workspaceId, id, messageId, availability, resolved, retry]);
  const notice = availability !== 'available' ? messageReplyNotice[availability] : failure?.id === id ? failure.message : undefined;
  const pending = !resolved && !notice;
  return <span className="composer-message-tag">
    <span className="composer-image" data-attachment-kind="message" aria-busy={pending}>
      {tag.source ? <MessageReference workspaceId={workspaceId} source={tag.source} images={tag.images} label={tag.label} />
        : <span className="message-tag-label"><Tag size={13} aria-hidden="true" />{pending ? 'Loading message…' : tag.label}</span>}
      <button type="button" className="icon-button" aria-label="Remove tagged message" disabled={disabled} onClick={onRemove}><X size={12} /></button>
    </span>
    {notice && <span className="message-tag-error" role={availability === 'checking' || availability === 'offline' ? 'status' : 'alert'}>
      {notice} {availability === 'available' && <button type="button" disabled={disabled} onClick={() => setRetry(value => value + 1)}>Try again</button>}
    </span>}
  </span>;
}

export function MessageReference({ workspaceId, source, images, label = 'Tagged message' }: { workspaceId: string; source: ConversationSource; images?: MessageImage[]; label?: string }) {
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
    <button className="message-reference" onClick={() => setOpen(true)}><Tag size={13} aria-hidden="true" /><span>{label}</span></button>
    {open && <Modal title="Original message" onClose={() => setOpen(false)}>
      {result?.status === 'available' ? <><div className="message-reference-text">{result.text}</div>{!!images?.length && <MessageImages workspaceId={workspaceId} images={images} thumbnails />}</> : <p role="status">{error || (result ? result.message : 'Loading original message…')}</p>}
    </Modal>}
  </>;
}
