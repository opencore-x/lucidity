import { useEffect, useRef, useState } from 'react';
import { Tag, X } from 'lucide-react';
import type { ConversationSource, ConversationSourceResult } from '@lucidity/shared';
import type { MessageImage } from '../src/protocol';
import { api, errorText } from './api';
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
  error?: string;
}

export function ComposerMessageTag({ workspaceId, tag, available, disabled, onChange, onRemove }: {
  workspaceId: string; tag: MessageTag; available: boolean; disabled: boolean;
  onChange: (tag: MessageTag) => void; onRemove: () => void;
}) {
  const changed = useRef(onChange); changed.current = onChange;
  useEffect(() => {
    if (!available || tag.source || tag.error) return;
    let stale = false;
    void api.request('messageSource', { workspaceId, messageId: tag.messageId }).then(result => {
      if (!stale) changed.current(result.status === 'available'
        ? { ...tag, source: result.source } : { ...tag, error: result.message });
    }).catch(cause => { if (!stale) changed.current({ ...tag, error: errorText(cause) }); });
    return () => { stale = true; };
  }, [workspaceId, tag, available]);
  const error = !available ? 'Update Lucidity on your computer to tag earlier messages.' : tag.error;
  return <span className="composer-message-tag">
    <span className="composer-image" data-attachment-kind="message" aria-busy={!tag.source && !error}>
      {tag.source ? <MessageReference workspaceId={workspaceId} source={tag.source} images={tag.images} label={tag.label} />
        : <span className="message-tag-label"><Tag size={13} aria-hidden="true" />{error ? tag.label : 'Loading message…'}</span>}
      <button type="button" className="icon-button" aria-label="Remove tagged message" disabled={disabled} onClick={onRemove}><X size={12} /></button>
    </span>
    {error && <span className="message-tag-error" role="alert">{error} {available && <button type="button" disabled={disabled} onClick={() => onChange({ ...tag, error: undefined })}>Try again</button>}</span>}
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
