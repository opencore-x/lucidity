import { useEffect, useRef, useState, type RefObject } from 'react';
import { Download, Ellipsis, FileImage, FileText, Film, FolderOpen } from 'lucide-react';
import type { ChatAttachment } from '@lucidity/shared';
import { isChatImage, type ChatImageDownload } from '../src/chatImageDownload';
import { nativePreviewExtension } from '../src/attachmentPreviewTypes';
import { api, errorText } from './api';
import { Modal } from './ui';
import { ImageHoverPreview } from './ImageHoverPreview';
import { ChatImageDialog } from './ChatImageDialog';

const attachmentKey = (attachment: ChatAttachment) => `${attachment.id}:${attachment.sha256}`;
type FileStatus = 'saved' | 'unavailable';
const usableFile = (generatedHere: boolean, status?: FileStatus) =>
  status === 'saved' || (generatedHere && status !== 'unavailable');
const unavailableFile = (generatedHere: boolean, status?: FileStatus) =>
  generatedHere && status !== 'saved' ? 'The original is unavailable or has changed. Save a copy of the attachment.' :
    'The saved file moved or changed. Save a new copy.';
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
  const [files, setFiles] = useState<Record<string, FileStatus>>({});
  const images = attachments.filter(item => !item.deleted && isChatImage(item.mediaType));
  const index = images.findIndex(item => attachmentKey(item) === selected);
  const image = active ? images[index] : undefined;
  const imageFileStatus = image && files[attachmentKey(image)];
  const imageGeneratedHere = local && image?.origin === 'generated';
  const saveLabel = local ? 'Save As' : 'Download';
  useEffect(() => {
    if (!active || !image) setSelected(undefined);
  }, [active, image]);

  const input = (attachment: ChatAttachment) => ({ workspaceId, requestId, attachment });
  const rememberFile = (attachment: ChatAttachment, status: FileStatus) =>
    setFiles(current => ({ ...current, [attachmentKey(attachment)]: status }));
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
      saveLabel={saveLabel} local={local} preview={thumbnail(attachment) || originals[attachmentKey(attachment)]}
      fileStatus={files[attachmentKey(attachment)]} setFileStatus={value => rememberFile(attachment, value)}
      onOpenImage={button => { opener.current = button; setSelected(attachmentKey(attachment)); }} />)}
    {image && <ChatImageDialog name={image.name} sourceKey={attachmentKey(image)}
      src={originals[attachmentKey(image)] || thumbnail(image)} previewOnly={!originals[attachmentKey(image)]}
      loadOriginal={signal => original(image, signal)}
      onSave={async signal => {
        const saved = await api.request('saveChatAttachment', input(image));
        if (saved && !signal.aborted) rememberFile(image, 'saved');
        return saved;
      }}
      onCopy={() => api.request('copyChatImage', input(image))}
      fileActions={usableFile(imageGeneratedHere, imageFileStatus) ? {
        unavailableMessage: unavailableFile(imageGeneratedHere, imageFileStatus),
        run: async (action, signal) => {
          const available = await api.request(action === 'drag' ? 'dragChatAttachment' : 'chatAttachmentFileMenu', input(image));
          if (!available && !signal.aborted) rememberFile(image, 'unavailable');
          return available;
        },
      } : undefined}
      saveLabel={saveLabel} opener={opener} onClose={() => setSelected(undefined)}
      index={index} count={images.length}
      navigate={next => setSelected(attachmentKey(images[next]!))} />}
  </div>;
}

function Attachment({ workspaceId, requestId, attachment, active, saveLabel, local, preview, fileStatus, setFileStatus, onOpenImage }: {
  workspaceId: string;
  requestId: string;
  attachment: ChatAttachment;
  active: boolean;
  saveLabel: string;
  local: boolean;
  preview?: string;
  fileStatus?: FileStatus;
  setFileStatus(status: FileStatus): void;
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
  const generatedHere = local && attachment.origin === 'generated';
  const canUseFile = usableFile(generatedHere, fileStatus);
  const quickLook = local && api.platform === 'darwin' && !!nativePreviewExtension(attachment.name, attachment.mediaType);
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
  const fileAction = canUseFile ? revealLabel : saveLabel;
  async function perform(kind: 'preview' | 'save' | 'reveal' | 'quickLook' | 'fileMenu' | 'drag') {
    const signal = current.current?.signal;
    if (!signal || busy) return;
    setBusy(true); setError(''); setNotice('');
    returnFocus.current = document.activeElement === action.current ? action : opener;
    const input = { workspaceId, requestId, attachment };
    try {
      if (kind === 'preview') {
        const next = await api.request('prepareChatAttachment', input);
        if (!signal.aborted) setUrl(next);
      } else if (kind === 'quickLook') {
        if (!await api.request('quickLookAttachment', input) && !signal.aborted)
          setNotice('Quick Look is unavailable. Open the attachment or save a copy.');
      } else if (kind !== 'save') {
        const method = kind === 'reveal' ? 'revealChatAttachment' : kind === 'drag' ? 'dragChatAttachment' : 'chatAttachmentFileMenu';
        const found = await api.request(method, input);
        if (!signal.aborted && !found) {
          setFileStatus('unavailable');
          setNotice(unavailableFile(generatedHere, fileStatus));
        }
      } else if (await api.request('saveChatAttachment', input) && !signal.aborted) {
        setFileStatus('saved');
      }
    } catch (cause) {
      if (!signal.aborted) setError(errorText(cause));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  const Icon = image ? FileImage : video ? Film : FileText;
  const status = deleted ? 'Deleted' : busy ? 'Working…' : `${Math.max(1, Math.round(attachment.size / 1024))} KB`;
  const chip = <button ref={opener} className="message-image-open chat-attachment-open" disabled={!!deleted}
    aria-disabled={busy} aria-keyshortcuts={quickLook && !deleted ? 'Space' : undefined}
    aria-busy={busy} title={attachment.caption || attachment.name}
    aria-label={`${deleted ? 'Deleted' : canPreview ? 'Open' : fileAction} ${attachment.name}`}
    draggable={!deleted && canUseFile}
    onDragStart={event => { event.preventDefault(); if (canUseFile) void perform('drag'); }}
    onKeyDown={event => {
      if (!quickLook || event.key !== ' ' || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) void perform('quickLook');
    }}
    onClick={event => {
      if (busy) return;
      if (image) onOpenImage(event.currentTarget);
      else void perform(canPreview ? 'preview' : canUseFile ? 'reveal' : 'save');
    }}>
    <Icon size={15} aria-hidden="true" />
    <span className="chat-attachment-label"><span className="message-image-name">{attachment.name}</span>
      <span className="chat-attachment-status">{status}</span></span>
  </button>;
  return <><div className="message-image chat-attachment">
    {image && !deleted ? <ImageHoverPreview src={preview || ''}>{chip}</ImageHoverPreview> : chip}
    {!deleted && (canPreview || canUseFile) && <button ref={action} className="chat-attachment-action"
      disabled={busy} title={saveLabel} aria-label={`${saveLabel} ${attachment.name}`} onClick={() => void perform('save')}>
      <Download size={15} aria-hidden="true" />
    </button>}
    {!deleted && canUseFile && canPreview && <button className="chat-attachment-action"
      disabled={busy} title={revealLabel} aria-label={`${revealLabel} ${attachment.name}`} onClick={() => void perform('reveal')}>
      <FolderOpen size={15} aria-hidden="true" />
    </button>}
    {!deleted && canUseFile && <button className="chat-attachment-action"
      disabled={busy} title="File actions" aria-haspopup="menu" aria-label={`File actions for ${attachment.name}`}
      onClick={() => void perform('fileMenu')}><Ellipsis size={15} aria-hidden="true" /></button>}
    {active && url && <Modal title={attachment.name} className="message-image-modal" returnFocus={returnFocus.current} onClose={() => setUrl('')}>
      {video ? <video controls src={url} style={{ maxWidth: '100%', maxHeight: '75vh' }} /> :
        <iframe title={attachment.name} src={url} sandbox="" style={{ width: '75vw', height: '75vh', border: 0 }} />}
    </Modal>}
  </div>
  {(error || notice) && <span className="chat-image-error" role="status">{error || notice}</span>}</>;
}
