import { useEffect, useRef, useState } from 'react';
import type { MessageImage } from '../src/protocol';
import { api, errorText } from './api';
import { Modal } from './ui';

function Attachment({ workspaceId, image }: { workspaceId: string; image: MessageImage }) {
  const ref = useRef<HTMLDivElement>(null);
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
  const label = `Attached image ${image.index + 1}`;
  return <div ref={ref} className="message-image">
    {dataUrl ? <button type="button" className="message-image-open" aria-label={`Open ${label.toLowerCase()}`} onClick={() => setExpanded(true)}>
      <img src={dataUrl} alt={label} />
    </button> : error ? <button type="button" title={error} onClick={() => setRetry(value => value + 1)}>Retry image</button>
      : <span role="status">Loading image…</span>}
    {expanded && dataUrl && <Modal title={label} className="message-image-modal" onClose={() => setExpanded(false)}>
      <img src={dataUrl} alt={label} />
    </Modal>}
  </div>;
}

export function MessageImages({ workspaceId, images }: { workspaceId: string; images: MessageImage[] }) {
  return <div className="message-images">{images.map(image => <Attachment key={`${workspaceId}:${image.requestId}:${image.steeringId ?? ''}:${image.index}`} workspaceId={workspaceId} image={image} />)}</div>;
}
