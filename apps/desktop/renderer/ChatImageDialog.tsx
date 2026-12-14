import type { RefObject } from 'react';
import { Modal } from './ui';

export function ChatImageDialog({ name, src, opener, onClose }: {
  name: string;
  src: string;
  opener: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const extension = /\.[^./]{1,12}$/.exec(name);
  const caption = <span className="chat-image-filename" title={name} aria-hidden="true">
    <span>{extension && extension.index > 0 ? name.slice(0, extension.index) : name}</span>
    {extension && extension.index > 0 && <span>{extension[0]}</span>}
  </span>;
  return <Modal title={name} compactTitle={caption} className="chat-image-modal" returnFocus={opener} onClose={onClose}>
    <img src={src} alt={name} title={name} />
  </Modal>;
}
