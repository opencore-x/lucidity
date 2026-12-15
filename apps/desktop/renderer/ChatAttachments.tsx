import { useEffect, useRef, useState } from 'react';
import { Download, FileImage, FileText, Film, Info } from 'lucide-react';
import type { ChatAttachment } from '@lucidity/shared';
import { api, errorText } from './api';
import { Modal } from './ui';
import { ImageHoverPreview } from './ImageHoverPreview';
import { ChatImageDialog } from './ChatImageDialog';

export function ChatAttachments({
  workspaceId,
  requestId,
  attachments,
}: {
  workspaceId: string;
  requestId: string;
  attachments: ChatAttachment[];
}) {
  return (
    <div className="message-images">
      {attachments.map((attachment) => (
        <Attachment
          key={`${workspaceId}:${requestId}:${attachment.id}:${!!attachment.deleted}`}
          workspaceId={workspaceId}
          requestId={requestId}
          attachment={attachment}
        />
      ))}
    </div>
  );
}

function Attachment({
  workspaceId,
  requestId,
  attachment,
}: {
  workspaceId: string;
  requestId: string;
  attachment: ChatAttachment;
}) {
  const [url, setUrl] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [expanded, setExpanded] = useState(false),
    [details, setDetails] = useState(false),
    [failedAction, setFailedAction] = useState<'open' | 'save'>('open');
  const pending = useRef<Promise<string> | undefined>(undefined);
  const opener = useRef<HTMLButtonElement>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (attachment.deleted)
      void api
        .request('prepareChatAttachment', { workspaceId, requestId, attachment })
        .catch(() => {});
  }, [attachment, workspaceId, requestId]);
  const image = /^image\/(jpeg|png|gif|webp|avif)$/.test(attachment.mediaType);
  const video = /^video\/(mp4|webm|quicktime)$/.test(attachment.mediaType);
  const preview = attachment.preview
    ? `data:image/jpeg;base64,${attachment.preview.dataBase64}`
    : undefined;
  async function load() {
    if (url) return url;
    if (pending.current) return pending.current;
    setBusy(true);
    setError('');
    const task = api.request('prepareChatAttachment', { workspaceId, requestId, attachment });
    pending.current = task;
    try {
      const next = await task;
      if (active.current) setUrl(next);
      return next;
    } catch (cause) {
      if (active.current) { setError(errorText(cause)); setFailedAction('open'); }
      throw cause;
    } finally {
      pending.current = undefined;
      if (active.current) setBusy(false);
    }
  }
  async function save() {
    setError('');
    setBusy(true);
    try {
      await api.request('saveChatAttachment', { workspaceId, requestId, attachment });
    } catch (cause) {
      if (active.current) { setError(errorText(cause)); setFailedAction('save'); }
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function open() {
    if (!image && !video && attachment.mediaType !== 'application/pdf') return save();
    try {
      await load();
      if (active.current) setExpanded(true);
    } catch {
      /* Retry stays on the attachment. */
    }
  }
  const needsUpdate = /^Computer update required\b/i.test(error);
  const status = attachment.deleted ? 'Deleted' : busy ? 'Loading…' : error ? (needsUpdate ? 'Update required' : 'Unavailable') : `${Math.max(1, Math.round(attachment.size / 1024))} KB`;
  const showDetails = !!error && !url;
  const Icon = image ? FileImage : video ? Film : FileText;
  const chip = (
    <button
      ref={opener}
      className="message-image-open chat-attachment-open"
      disabled={!!attachment.deleted || busy}
      aria-busy={busy}
      onClick={() => showDetails ? setDetails(true) : void open()}
      onPointerEnter={(event) => {
        if (image && event.pointerType !== 'touch' && !attachment.deleted && !error)
          void load().catch(() => {});
      }}
      title={attachment.caption || attachment.name}
      aria-label={`${attachment.deleted ? 'Deleted' : showDetails ? 'View availability details for' : 'Open'} ${attachment.name}`}
    >
      <Icon size={15} aria-hidden="true" />
      <span className="chat-attachment-label">
        <span className="message-image-name">{attachment.name}</span>
        <span className={`chat-attachment-status${error ? ' is-unavailable' : ''}`} role={error ? 'status' : undefined}>{status}</span>
      </span>
    </button>
  );
  return (
    <div className="message-image chat-attachment">
      {image && !attachment.deleted ? (
        <ImageHoverPreview src={url || preview || ''}>{chip}</ImageHoverPreview>
      ) : (
        chip
      )}
      {!image && !attachment.deleted && (
        <button
          className="chat-attachment-action"
          disabled={busy}
          onClick={() => error ? setDetails(true) : void save()}
          title={error ? 'Attachment availability details' : 'Save attachment'}
          aria-label={`${error ? 'Availability details for' : 'Save'} ${attachment.name}`}
        >
          {error ? <Info size={15} aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}
        </button>
      )}
      {details && <Modal title={needsUpdate ? 'Computer update required' : 'Attachment unavailable'}
        className="attachment-status-modal" onClose={() => setDetails(false)}
        footer={<button type="button" onClick={() => { setDetails(false); void (failedAction === 'save' ? save() : open()); }}>{needsUpdate ? 'Check again' : 'Try again'}</button>}>
        <p className="attachment-status-name">{attachment.name}</p>
        <p>{needsUpdate ? 'Update Lucidity on the computer holding this file, then check again to open or save it.' : error}</p>
      </Modal>}
      {expanded && url && (image ? (
        <ChatImageDialog name={attachment.name} src={url} opener={opener} onClose={() => setExpanded(false)} />
      ) : (
        <Modal
          title={attachment.name}
          className="message-image-modal"
          onClose={() => setExpanded(false)}
        >
          {video ? (
            <video controls src={url} style={{ maxWidth: '100%', maxHeight: '75vh' }} />
          ) : (
            <iframe
              title={attachment.name}
              src={url}
              sandbox=""
              style={{ width: '75vw', height: '75vh', border: 0 }}
            />
          )}
        </Modal>
      ))}
    </div>
  );
}
