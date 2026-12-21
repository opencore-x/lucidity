import { useEffect, useRef, useState, type RefObject } from 'react';
import { Download, FileImage, FileText, Film, FolderOpen } from 'lucide-react';
import type { ChatAttachment } from '@lucidity/shared';
import { isChatImage, type ChatImageDownload } from '../src/chatImageDownload';
import { api, errorText } from './api';
import { Modal } from './ui';
import { ImageHoverPreview } from './ImageHoverPreview';
import { ChatImageDialog } from './ChatImageDialog';

const attachmentKey = (attachment: ChatAttachment) => `${attachment.id}:${attachment.sha256}`;
const thumbnail = (attachment: ChatAttachment) => attachment.preview
  ? `data:image/jpeg;base64,${attachment.preview.dataBase64}` : undefined;
const imageQueue = new Set<() => void>();
let imageDownloads = 0;

function queueOriginal(read: () => Promise<ChatImageDownload>, signal: AbortSignal) {
  return new Promise<ChatImageDownload>((resolve, reject) => {
    signal.throwIfAborted();
    const cancel = () => { imageQueue.delete(start); reject(signal.reason); };
    const start = () => {
      imageQueue.delete(start);
      signal.removeEventListener('abort', cancel);
      imageDownloads++;
      void read().then(resolve, reject).finally(() => {
        imageDownloads--;
        imageQueue.values().next().value?.();
      });
    };
    if (imageDownloads < 2) start();
    else {
      imageQueue.add(start);
      signal.addEventListener('abort', cancel, { once: true });
    }
  });
}

export function ChatAttachments({ workspaceId, requestId, attachments, active = true, local = false }: {
  workspaceId: string;
  requestId: string;
  attachments: ChatAttachment[];
  active?: boolean;
  local?: boolean;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<string>();
  const [originals, setOriginals] = useState<Record<string, string>>({});
  const [downloads, setDownloads] = useState<Record<string, boolean>>({});
  const images = attachments.filter(item => !item.deleted && isChatImage(item.mediaType));
  const index = images.findIndex(item => attachmentKey(item) === selected);
  const image = active ? images[index] : undefined;
  const saveLabel = local ? 'Save As' : 'Download';
  useEffect(() => {
    if (!active || !image) setSelected(undefined);
  }, [active, image]);

  const input = (attachment: ChatAttachment) => ({ workspaceId, requestId, attachment });
  const rememberDownload = (attachment: ChatAttachment, saved: boolean) =>
    setDownloads(current => ({ ...current, [attachmentKey(attachment)]: saved }));
  async function original(attachment: ChatAttachment, signal: AbortSignal) {
    const result = await queueOriginal(() => api.request('loadChatImage', input(attachment)), signal);
    signal.throwIfAborted();
    if ('message' in result) throw new Error(result.message);
    setOriginals(cache => ({ ...cache, [attachmentKey(attachment)]: result.url }));
    return result.url;
  }

  return <div className="message-images">
    {attachments.map(attachment => <Attachment key={`${attachmentKey(attachment)}:${!!attachment.deleted}`}
      workspaceId={workspaceId} requestId={requestId} attachment={attachment} active={active}
      saveLabel={saveLabel} preview={thumbnail(attachment) || originals[attachmentKey(attachment)]}
      saved={!!downloads[attachmentKey(attachment)]} setSaved={value => rememberDownload(attachment, value)}
      onOpenImage={button => { opener.current = button; setSelected(attachmentKey(attachment)); }} />)}
    {image && <ChatImageDialog name={image.name} sourceKey={attachmentKey(image)}
      src={originals[attachmentKey(image)] || thumbnail(image)} previewOnly={!originals[attachmentKey(image)]}
      loadOriginal={signal => original(image, signal)}
      onSave={async signal => {
        const saved = await api.request('saveChatAttachment', input(image));
        if (saved && !signal.aborted) rememberDownload(image, true);
        return saved;
      }}
      onCopy={() => api.request('copyChatImage', input(image))}
      saveLabel={saveLabel} opener={opener} onClose={() => setSelected(undefined)}
      index={index} count={images.length}
      navigate={next => setSelected(attachmentKey(images[next]!))} />}
  </div>;
}

function Attachment({ workspaceId, requestId, attachment, active, saveLabel, preview, saved, setSaved, onOpenImage }: {
  workspaceId: string;
  requestId: string;
  attachment: ChatAttachment;
  active: boolean;
  saveLabel: string;
  preview?: string;
  saved: boolean;
  setSaved(saved: boolean): void;
  onOpenImage(button: HTMLButtonElement): void;
}) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<RefObject<HTMLButtonElement | null>>(opener);
  const current = useRef<AbortController>(null);
  const image = isChatImage(attachment.mediaType);
  const video = /^video\/(mp4|webm|quicktime)$/.test(attachment.mediaType);
  const canPreview = image || video || attachment.mediaType === 'application/pdf';
  const { id, deleted } = attachment;
  useEffect(() => {
    if (!active) { setUrl(''); setError(''); setNotice(''); setBusy(false); return; }
    const controller = new AbortController();
    current.current = controller;
    return () => { controller.abort(); current.current = null; };
  }, [active]);
  useEffect(() => {
    if (deleted) void api.request('prepareChatAttachment', { workspaceId, requestId, attachment }).catch(() => {});
  }, [workspaceId, requestId, id, deleted]);

  const revealLabel = api.platform === 'darwin' ? 'Show in Finder' : 'Show in folder';
  const fileAction = saved ? revealLabel : saveLabel;
  async function perform(kind: 'preview' | 'save' | 'reveal') {
    const signal = current.current?.signal;
    if (!signal || busy) return;
    setBusy(true); setError(''); setNotice('');
    returnFocus.current = document.activeElement === action.current ? action : opener;
    const input = { workspaceId, requestId, attachment };
    try {
      if (kind === 'preview') {
        const next = await api.request('prepareChatAttachment', input);
        if (!signal.aborted) setUrl(next);
      } else if (kind === 'reveal') {
        const found = await api.request('revealChatAttachment', input);
        if (!signal.aborted && !found) {
          setSaved(false);
          setNotice('The saved file moved or changed. Save a new copy.');
        }
      } else if (await api.request('saveChatAttachment', input) && !signal.aborted) {
        setSaved(true);
      }
    } catch (cause) {
      if (!signal.aborted) setError(errorText(cause));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  const Icon = image ? FileImage : video ? Film : FileText;
  const status = deleted ? 'Deleted' : busy ? 'Working…' : `${Math.max(1, Math.round(attachment.size / 1024))} KB`;
  const chip = <button ref={opener} className="message-image-open chat-attachment-open" disabled={!!deleted || busy}
    aria-busy={busy} title={attachment.caption || attachment.name}
    aria-label={`${deleted ? 'Deleted' : canPreview ? 'Open' : fileAction} ${attachment.name}`}
    onClick={event => image ? onOpenImage(event.currentTarget) : void perform(canPreview ? 'preview' : saved ? 'reveal' : 'save')}>
    <Icon size={15} aria-hidden="true" />
    <span className="chat-attachment-label"><span className="message-image-name">{attachment.name}</span>
      <span className="chat-attachment-status">{status}</span></span>
  </button>;
  return <><div className="message-image chat-attachment">
    {image && !deleted ? <ImageHoverPreview src={preview || ''}>{chip}</ImageHoverPreview> : chip}
    {!deleted && (canPreview || saved) && <button ref={action} className="chat-attachment-action"
      disabled={busy} title={saveLabel} aria-label={`${saveLabel} ${attachment.name}`} onClick={() => void perform('save')}>
      <Download size={15} aria-hidden="true" />
    </button>}
    {!deleted && saved && canPreview && <button className="chat-attachment-action"
      disabled={busy} title={revealLabel} aria-label={`${revealLabel} ${attachment.name}`} onClick={() => void perform('reveal')}>
      <FolderOpen size={15} aria-hidden="true" />
    </button>}
    {active && url && <Modal title={attachment.name} className="message-image-modal" returnFocus={returnFocus.current} onClose={() => setUrl('')}>
      {video ? <video controls src={url} style={{ maxWidth: '100%', maxHeight: '75vh' }} /> :
        <iframe title={attachment.name} src={url} sandbox="" style={{ width: '75vw', height: '75vh', border: 0 }} />}
    </Modal>}
  </div>
  {(error || notice) && <span className="chat-image-error" role="status">{error || notice}</span>}</>;
}
