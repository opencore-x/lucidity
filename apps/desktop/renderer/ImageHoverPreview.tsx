import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** A transient preview that never moves the transcript or takes the editor's focus. */
export function ImageHoverPreview({ src, fallbackSrc, children }: { src: string; fallbackSrc?: string; children: ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [hovered, setHovered] = useState(false);
  const [preview, setPreview] = useState<{ src: string; left: number; top: number; width: number; height: number; above: boolean }>();
  useEffect(() => {
    if (!hovered || !src) return;
    let active = true;
    const image = new Image();
    const dismiss = () => { setHovered(false); setPreview(undefined); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation(); dismiss();
    };
    const timer = setTimeout(() => {
      let loadedSrc = src;
      image.onerror = () => {
        if (!active || !fallbackSrc || loadedSrc === fallbackSrc) return;
        loadedSrc = fallbackSrc;
        image.src = fallbackSrc;
      };
      image.onload = () => {
        if (!active || !anchor.current || !image.naturalWidth || !image.naturalHeight) return;
        const rect = anchor.current.getBoundingClientRect();
        const margin = 12, gap = 10;
        const aboveRoom = rect.top - gap - margin;
        const belowRoom = window.innerHeight - rect.bottom - gap - margin;
        const above = aboveRoom >= Math.min(360, belowRoom);
        const heightLimit = Math.min(420, above ? aboveRoom : belowRoom);
        if (heightLimit < 40) return;
        const scale = Math.min(1, (window.innerWidth - margin * 2) / image.naturalWidth,
          620 / image.naturalWidth, heightLimit / image.naturalHeight);
        const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
        setPreview({ src: loadedSrc, width, height, above,
          left: Math.max(margin, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - margin)),
          top: above ? rect.top - gap - height : rect.bottom + gap });
      };
      image.src = src;
    }, 180);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    document.addEventListener('keydown', escape, true);
    return () => {
      active = false; clearTimeout(timer); image.onload = null; image.onerror = null;
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
      document.removeEventListener('keydown', escape, true);
    };
  }, [hovered, src, fallbackSrc]);
  const dismiss = () => { setHovered(false); setPreview(undefined); };
  return <span ref={anchor} className="image-hover-target"
    onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }}
    onPointerLeave={dismiss} onPointerDown={dismiss}>
    {children}
    {hovered && preview && (preview.src === src || preview.src === fallbackSrc) && createPortal(
      <div className="image-hover-preview" aria-hidden="true" style={{ left: preview.left, top: preview.top,
        width: preview.width, height: preview.height, transformOrigin: preview.above ? 'bottom center' : 'top center' }}>
        <img src={preview.src} alt="" />
      </div>, document.body)}
  </span>;
}
