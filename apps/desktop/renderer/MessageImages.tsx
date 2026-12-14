import { useEffect, useRef, useState } from 'react';
import { FileImage, FileText } from 'lucide-react';
import type { MessageImage } from '../src/protocol';
import { api, errorText } from './api';
import { ImageHoverPreview } from './ImageHoverPreview';
import { ChatImageDialog } from './ChatImageDialog';

function Attachment({ workspaceId, image, thumbnail }: { workspaceId: string; image: MessageImage; thumbnail?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [dataUrl, setDataUrl] = useState(image.dataUrl);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (image.dataUrl) { setDataUrl(image.dataUrl); return; }
    let stale = false, started = false;
    const observer = new IntersectionObserver(entries => {
      if (started || !entries.some(entry => entry.isIntersecting)) return;
      started = true; observer.disconnect(); setError('');
      void api.request('messageImage', { workspaceId, requestId: image.requestId, steeringId: image.steeringId, index: image.index })
        .then(value => { if (!stale) setDataUrl(value); })
        .catch(cause => { if (!stale) setError(errorText(cause)); });
    }, { rootMargin: '200px' });
    if (ref.current) observer.observe(ref.current);
    return () => { stale = true; observer.disconnect(); };
  }, [workspaceId, image.requestId, image.steeringId, image.index, image.dataUrl, retry]);
  const label = image.name || `Image ${image.index + 1}`;
  const chip = <button ref={opener} type="button" className="message-image-open" disabled={!dataUrl && !error}
    aria-label={error ? `Retry ${label}` : dataUrl ? `Open ${label}` : `Loading ${label}`}
    onClick={() => dataUrl ? setExpanded(true) : setRetry(value => value + 1)}>
    {thumbnail && dataUrl ? <img className="message-image-thumbnail" src={dataUrl} alt={label} /> : <FileImage size={15} aria-hidden="true" />}
    <span className="message-image-name">{label}</span>
    {error && <span className="message-image-retry">Retry</span>}
  </button>;
  return <div ref={ref} className="message-image">
    {dataUrl ? <ImageHoverPreview src={dataUrl}>{chip}</ImageHoverPreview> : chip}
    {expanded && dataUrl && <ChatImageDialog name={label} src={dataUrl} opener={opener} onClose={() => setExpanded(false)} />}
  </div>;
}

export function MessageImages({ workspaceId, images, fileNames = [], thumbnails }: { workspaceId: string; images: MessageImage[]; fileNames?: string[]; thumbnails?: boolean }) {
  return <div className="message-images">
    {images.map(image => <Attachment key={`${workspaceId}:${image.requestId}:${image.steeringId ?? ''}:${image.index}`} workspaceId={workspaceId} image={image} thumbnail={thumbnails} />)}
    {fileNames.map((name, index) => <span className="message-image" key={`file:${index}:${name}`}>
      <span className="message-image-open message-document" title={name}>
        <FileText size={15} aria-hidden="true" /><span className="message-image-name">{name}</span>
      </span>
    </span>)}
  </div>;
}
