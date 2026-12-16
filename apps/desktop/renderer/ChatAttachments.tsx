import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileImage, FileText, Film, Info } from 'lucide-react';
import type { ChatAttachment } from '@lucidity/shared';
import { isChatImage, type ChatImageDownload } from '../src/chatImageDownload';
import { api, errorText } from './api';
import { Modal } from './ui';
import { ImageHoverPreview } from './ImageHoverPreview';
import { ChatImageDialog } from './ChatImageDialog';

const RETRY_DELAYS = [750, 2500];
const imageQueue = new Set<() => void>();
let imageDownloads = 0;

function queueImageDownload(read: () => Promise<ChatImageDownload>, signal?: AbortSignal) {
  return new Promise<ChatImageDownload | undefined>((resolve, reject) => {
    if (signal?.aborted) { resolve(undefined); return; }
    const cancel = () => { imageQueue.delete(start); resolve(undefined); };
    const start = () => {
      imageQueue.delete(start);
      signal?.removeEventListener('abort', cancel);
      imageDownloads++;
      void read().then(resolve, reject).finally(() => {
        imageDownloads--;
        imageQueue.values().next().value?.();
      });
    };
    if (imageDownloads < 2) start();
    else {
      imageQueue.add(start);
      signal?.addEventListener('abort', cancel, { once: true });
    }
  });
}

type ImageAvailability = { autoLoad?: boolean; connected?: boolean; reconnect?: number };

export function ChatAttachments({
  workspaceId,
  requestId,
  attachments,
  ...availability
}: {
  workspaceId: string;
  requestId: string;
  attachments: ChatAttachment[];
} & ImageAvailability) {
  return (
    <div className="message-images">
      {attachments.map((attachment) => (
        <Attachment
          key={`${workspaceId}:${requestId}:${attachment.id}:${attachment.sha256}:${!!attachment.deleted}`}
          workspaceId={workspaceId}
          requestId={requestId}
          attachment={attachment}
          {...availability}
        />
      ))}
    </div>
  );
}

function Attachment({
  workspaceId,
  requestId,
  attachment,
  autoLoad = true,
  connected = true,
  reconnect = 0,
}: {
  workspaceId: string;
  requestId: string;
  attachment: ChatAttachment;
} & ImageAvailability) {
  const [url, setUrl] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [expanded, setExpanded] = useState(false),
    [details, setDetails] = useState(false),
    [failedAction, setFailedAction] = useState<'open' | 'save'>('open');
  const [visible, setVisible] = useState(false);
  const [imageFailure, setImageFailure] = useState<{ message: string; retryable: boolean; reconnect: number; attempt: number }>();
  const pending = useRef<Promise<string | undefined> | undefined>(undefined);
  const latestAttachment = useRef(attachment);
  latestAttachment.current = attachment;
  const row = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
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
  const image = isChatImage(attachment.mediaType);
  const video = /^video\/(mp4|webm|quicktime)$/.test(attachment.mediaType);
  const preview = attachment.preview
    ? `data:image/jpeg;base64,${attachment.preview.dataBase64}`
    : undefined;
  const loadImage = useCallback((connection: number, attempt: number, signal?: AbortSignal) => {
    if (pending.current) return pending.current;
    setBusy(true);
    const task = queueImageDownload(() => api.request('loadChatImage', { workspaceId, requestId, attachment: latestAttachment.current }), signal)
      .catch(cause => ({ message: errorText(cause), retryable: false }))
      .then(result => {
        if (!result || !active.current) return;
        if ('url' in result) {
          if (document.activeElement === retryButton.current) opener.current?.focus({ preventScroll: true });
          setUrl(result.url);
          setImageFailure(undefined);
          return result.url;
        }
        setUrl('');
        setImageFailure({ ...result, reconnect: connection, attempt });
      }).finally(() => {
        pending.current = undefined;
        if (active.current) setBusy(false);
      });
    pending.current = task;
    return task;
  }, [workspaceId, requestId]);
  useEffect(() => {
    if (!autoLoad || !image || attachment.deleted || !row.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    observer.observe(row.current);
    return () => { observer.disconnect(); setVisible(false); };
  }, [autoLoad, image, attachment.deleted]);
  useEffect(() => {
    if (!autoLoad || !visible || !image || attachment.deleted || url || imageFailure?.retryable === false) return;
    const sameConnection = imageFailure?.reconnect === reconnect;
    const attempt = sameConnection ? imageFailure.attempt + 1 : 0;
    const delay = attempt ? RETRY_DELAYS[attempt - 1] : 0;
    if (delay === undefined || (imageFailure && !connected)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => { void loadImage(reconnect, attempt, controller.signal); }, delay);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [autoLoad, visible, image, attachment.deleted, url, imageFailure, reconnect, connected, loadImage]);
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
    if (image) {
      if (await loadImage(reconnect, 0) && active.current) setExpanded(true);
      return;
    }
    if (!image && !video && attachment.mediaType !== 'application/pdf') return save();
    try {
      await load();
      if (active.current) setExpanded(true);
    } catch {
      /* Retry stays on the attachment. */
    }
  }
  const needsUpdate = /^Computer update required\b/i.test(imageFailure?.message ?? error);
  const status = attachment.deleted ? 'Deleted' : busy ? 'Loading…'
    : imageFailure?.retryable ? (connected ? 'Interrupted' : 'Offline')
    : error || imageFailure ? (needsUpdate ? 'Update required' : 'Unavailable') : `${Math.max(1, Math.round(attachment.size / 1024))} KB`;
  const showDetails = !!error && !url;
  const Icon = image ? FileImage : video ? Film : FileText;
  const chip = (
    <button
      ref={opener}
      className="message-image-open chat-attachment-open"
      disabled={!!attachment.deleted || (!image && busy)}
      aria-busy={busy}
      onClick={() => showDetails ? setDetails(true) : void open()}
      title={attachment.caption || attachment.name}
      aria-label={`${attachment.deleted ? 'Deleted' : showDetails ? 'View availability details for' : 'Open'} ${attachment.name}`}
    >
      <Icon size={15} aria-hidden="true" />
      <span className="chat-attachment-label">
        <span className="message-image-name">{attachment.name}</span>
        <span className={`chat-attachment-status${error || imageFailure ? ' is-unavailable' : ''}`} role={error || imageFailure ? 'status' : undefined}>{status}</span>
      </span>
    </button>
  );
  return (
    <><div ref={row} className="message-image chat-attachment">
      {image && !attachment.deleted ? (
        <ImageHoverPreview src={url || preview || ''} fallbackSrc={preview}>{chip}</ImageHoverPreview>
      ) : (
        chip
      )}
      {image && imageFailure && <button ref={retryButton} className="chat-attachment-action chat-image-retry" aria-disabled={busy}
        onClick={() => { if (!busy) void loadImage(reconnect, 0); }} aria-label={`Retry ${attachment.name}`}>Retry</button>}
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
    {imageFailure && !imageFailure.retryable && !busy && <span className="chat-image-error" role="status">
      {needsUpdate ? 'Update Lucidity on the computer holding this image.' : imageFailure.message}
    </span>}</>
  );
}
