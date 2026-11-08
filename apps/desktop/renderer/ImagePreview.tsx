import { useEffect, useState } from 'react';
import { api, errorText } from './api';

export const isImage = (path: string) => /\.(png|jpe?g|gif|webp)$/i.test(path);

export function ImagePreview({ workspaceId, path, available }: { workspaceId: string; path: string; available: boolean }) {
  const [dataUrl, setDataUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!available) return;
    let stale = false;
    setDataUrl('');
    setError('');
    void api.request('imagePreview', { workspaceId, path }).then(image => {
      if (!stale) setDataUrl(image.dataUrl);
    }).catch(cause => { if (!stale) setError(errorText(cause)); });
    return () => { stale = true; };
  }, [workspaceId, path, available]);
  if (!available || error || !dataUrl) return <div className="editor-empty" role="status">
    <h2>{error ? 'Cannot preview this image.' : 'Image preview'}</h2>
    <p>{!available ? 'Image previews need an update on your paired computer.' : error || 'Loading image…'}</p>
  </div>;
  return <div className="image-preview"><img src={dataUrl} alt={path} onError={() => setError('The image could not be decoded.')} /></div>;
}
