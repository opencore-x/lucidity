import { useEffect, useState } from 'react';
import type { RequestImage, RepositoryRequest } from '@lucidity/shared';
import { api, errorText } from './api';
import { Modal } from './ui';

export function RequestImages({ row, onReady }: { row: RepositoryRequest; onReady: (key: string) => void }) {
  const [images, setImages] = useState<RequestImage[]>();
  const [error, setError] = useState(''), [retry, setRetry] = useState(0);
  const [expanded, setExpanded] = useState<number>();
  const key = `${row.id}:${row.digest}`, count = row.images?.length ?? 0;
  useEffect(() => {
    let live = true;
    onReady(''); setImages(undefined); setError('');
    void api.request('repositoryRequestImages', { id: row.id }).then(async value => {
      if (value.length !== count) throw Error('Some screenshots are missing. Try again before approving.');
      await Promise.all(value.map(image => new Promise<void>((resolve, reject) => {
        const preview = new Image();
        preview.onload = () => resolve(); preview.onerror = () => reject(Error('A screenshot could not be opened. Ask the sender to attach it again.'));
        preview.src = `data:${image.mediaType};base64,${image.dataBase64}`;
      })));
      if (live) { setImages(value); onReady(key); }
    }).catch(cause => { if (live) setError(errorText(cause)); });
    return () => { live = false; };
  }, [row.id, key, count, retry, onReady]);
  return <section aria-label="Attached screenshots" className="request-images">
    <h4>{count} screenshot{count === 1 ? '' : 's'}</h4>
    {error ? <div role="alert"><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Retry images</button></div> : !images && <p role="status">Loading screenshots…</p>}
    {images?.map((image, index) => <figure key={index}>
      <button type="button" aria-label={`Open ${image.name || `screenshot ${index + 1}`}`} onClick={() => setExpanded(index)}>
        <img src={`data:${image.mediaType};base64,${image.dataBase64}`} alt={image.caption || image.name || `Screenshot ${index + 1}`} />
      </button><figcaption>{image.caption || image.name || `Screenshot ${index + 1}`}</figcaption>
    </figure>)}
    {expanded !== undefined && images?.[expanded] && <Modal title={images[expanded].name || 'Screenshot'} className="message-image-modal" onClose={() => setExpanded(undefined)}>
      <img src={`data:${images[expanded].mediaType};base64,${images[expanded].dataBase64}`} alt={images[expanded].caption || 'Attached screenshot'} />
      {images[expanded].caption && <p>{images[expanded].caption}</p>}
    </Modal>}
  </section>;
}
