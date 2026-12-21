import { useEffect, useRef, useState } from 'react';
import { Download, FileImage, FileText } from 'lucide-react';
import type { MessageImage } from '../src/protocol';
import { api, errorText } from './api';
import { ImageHoverPreview } from './ImageHoverPreview';
import { ChatImageDialog } from './ChatImageDialog';

const keyFor = (image: MessageImage) => JSON.stringify([image.requestId, image.steeringId, image.index]);
const labelFor = (image: MessageImage) => image.name || `Image ${image.index + 1}`;
const inputFor = (workspaceId: string, { requestId, steeringId, index }: MessageImage) => ({ workspaceId, requestId, steeringId, index });

export function MessageImages({ workspaceId, images, fileNames = [], thumbnails, saveLabel = 'Save As', active = true }: {
  workspaceId: string; images: MessageImage[]; fileNames?: string[]; thumbnails?: boolean; saveLabel?: string; active?: boolean;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<string>();
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const index = images.findIndex(image => keyFor(image) === selected);
  const image = active ? images[index] : undefined;
  useEffect(() => { if (!image) setSelected(undefined); }, [image]);
  async function save(image: MessageImage) {
    setError('');
    try { return await api.request('exportMessageImage', { ...inputFor(workspaceId, image), action: 'save' }); }
    catch (cause) { setError(errorText(cause)); return false; }
  }
  return <div className="message-images">
    {images.map(image => {
      const key = keyFor(image), name = labelFor(image), src = image.dataUrl || loaded[key];
      const button = <button type="button" className="message-image-open chat-attachment-open"
        aria-label={`Open ${name}`} title={name}
        onClick={event => { opener.current = event.currentTarget; setSelected(key); }}>
        {thumbnails && src ? <img className="message-image-thumbnail" src={src} alt="" /> : <FileImage size={15} aria-hidden="true" />}
        <span className="message-image-name">{name}</span>
      </button>;
      return <span className="message-image chat-attachment" key={key}>
        {src ? <ImageHoverPreview src={src}>{button}</ImageHoverPreview> : button}
        <button className="chat-attachment-action" aria-label={`${saveLabel} ${name}`} title={saveLabel} onClick={() => void save(image)}>
          <Download size={15} aria-hidden="true" />
        </button>
      </span>;
    })}
    {fileNames.map((name, index) => <span className="message-image" key={`file:${index}:${name}`}>
      <span className="message-image-open message-document" title={name}>
        <FileText size={15} aria-hidden="true" /><span className="message-image-name">{name}</span>
      </span>
    </span>)}
    {error && <span className="chat-image-error" role="status">{error}</span>}
    {image && <ChatImageDialog name={labelFor(image)} sourceKey={keyFor(image)} src={image.dataUrl || loaded[keyFor(image)]}
      loadOriginal={async signal => {
        const url = await api.request('messageImage', inputFor(workspaceId, image));
        signal.throwIfAborted();
        setLoaded(current => ({ ...current, [keyFor(image)]: url }));
        return url;
      }}
      saveLabel={saveLabel} onSave={() => api.request('exportMessageImage', { ...inputFor(workspaceId, image), action: 'save' })}
      onCopy={async () => { await api.request('exportMessageImage', { ...inputFor(workspaceId, image), action: 'copy' }); }}
      opener={opener} onClose={() => setSelected(undefined)} index={index} count={images.length}
      navigate={next => setSelected(keyFor(images[next]!))} />}
  </div>;
}
