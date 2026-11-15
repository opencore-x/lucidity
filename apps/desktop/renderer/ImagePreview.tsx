import { useEffect, useState } from 'react';
import { api, errorText } from './api';
import { imageKey, imagePreviews } from './fileResources';

export const isImage = (path: string) => /\.(png|jpe?g|gif|webp)$/i.test(path);

export function ImagePreview({ workspaceId, path, available }: { workspaceId: string; path: string; available: boolean }) {
  const key = imageKey(workspaceId, path);
  const [dataUrl, setDataUrl] = useState(() => imagePreviews.peek(key)?.dataUrl ?? '');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!available) return;
    let stale = false;
    setError('');
    const refresh = () => {
      if (document.hidden) return;
      void imagePreviews.load(key, () => api.request('imagePreview', { workspaceId, path }), 30_000).then(image => {
        if (!stale) { setDataUrl(image.dataUrl); setError(''); }
      }).catch(cause => { if (!stale) setError(errorText(cause)); });
    };
    refresh();
    const timer = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { stale = true; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [workspaceId, path, available, key]);
  if (!available || !dataUrl) return <div className="editor-empty" role="status">
    <h2>{error ? 'Cannot preview this image.' : 'Image preview'}</h2>
    <p>{!available ? 'Image previews need an update on your paired computer.' : error || 'Loading image…'}</p>
  </div>;
  return <div className="image-preview">
    <img src={dataUrl} alt={path} onError={() => { imagePreviews.delete(key); setDataUrl(''); setError('The image could not be decoded.'); }} />
    {error && <p className="image-preview-notice" role="status">{error} Showing the previous preview.</p>}
  </div>;
}
