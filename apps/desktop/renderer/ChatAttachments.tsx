import { useEffect, useRef, useState } from 'react';
import { Download, FileImage, FileText, Film } from 'lucide-react';
import type { ChatAttachment } from '@lucidity/shared';
import { api, errorText } from './api';
import { Modal } from './ui';
import { ImageHoverPreview } from './ImageHoverPreview';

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
    [expanded, setExpanded] = useState(false);
  const pending = useRef<Promise<string> | undefined>(undefined);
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
      if (active.current) setError(errorText(cause));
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
      if (active.current) setError(errorText(cause));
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
  const Icon = image ? FileImage : video ? Film : FileText;
  const chip = (
    <button
      className="message-image-open"
      disabled={!!attachment.deleted}
      aria-busy={busy}
      onClick={() => void open()}
      onPointerEnter={(event) => {
        if (image && event.pointerType !== 'touch' && !attachment.deleted)
          void load().catch(() => {});
      }}
      title={error || attachment.caption || attachment.name}
      aria-label={`${attachment.deleted ? 'Deleted' : 'Open'} ${attachment.name}`}
    >
      {preview && !attachment.deleted ? (
        <img className="message-image-thumbnail" src={preview} alt="" />
      ) : (
        <Icon size={16} aria-hidden="true" />
      )}
      <span className="message-image-name">{attachment.name}</span>
      <span>
        {attachment.deleted
          ? 'Deleted'
          : busy
            ? 'Loading…'
            : error
              ? 'Retry'
              : `${Math.max(1, Math.round(attachment.size / 1024))} KB`}
      </span>
    </button>
  );
  return (
    <div className="message-image">
      {image && !attachment.deleted ? (
        <ImageHoverPreview src={url || preview || ''}>{chip}</ImageHoverPreview>
      ) : (
        chip
      )}
      {!attachment.deleted && (
        <button
          className="message-image-open"
          disabled={busy}
          onClick={() => void save()}
          aria-label={`Save ${attachment.name}`}
        >
          <Download size={15} />
        </button>
      )}
      {error && (
        <span role="status" className="message-image-retry">
          {error}
        </span>
      )}
      {expanded && url && (
        <Modal
          title={attachment.name}
          className="message-image-modal"
          onClose={() => setExpanded(false)}
        >
          {image ? (
            <img src={url} alt={attachment.name} />
          ) : video ? (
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
      )}
    </div>
  );
}
