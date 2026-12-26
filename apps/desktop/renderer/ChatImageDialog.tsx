import { useEffect, useRef, useState, type RefObject } from 'react';
import { ChevronLeft, ChevronRight, Copy, Download, Ellipsis, LoaderCircle, Minus, Plus } from 'lucide-react';
import { errorText } from './api';
import { Modal } from './ui';

interface ImageActions {
  src?: string;
  previewOnly?: boolean;
  loadOriginal?: (signal: AbortSignal) => Promise<string>;
  onSave?: (signal: AbortSignal) => Promise<boolean>;
  onCopy?: () => Promise<void>;
  fileActions?: {
    unavailableMessage: string;
    run(action: 'menu' | 'drag', signal: AbortSignal): Promise<boolean>;
  };
  saveLabel?: string;
}

export function ChatImageDialog({ name, sourceKey, opener, onClose, index = 0, count = 1, navigate, ...actions }: ImageActions & {
  name: string;
  sourceKey?: string;
  opener: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  index?: number;
  count?: number;
  navigate?: (index: number) => void;
}) {
  const extension = /\.[^./]{1,12}$/.exec(name);
  const change = (step: number) => {
    if (index + step >= 0 && index + step < count) navigate?.(index + step);
  };
  const caption = <span className="chat-image-filename" title={name} aria-hidden="true">
    <span>{extension && extension.index > 0 ? name.slice(0, extension.index) : name}</span>
    {extension && extension.index > 0 && <span>{extension[0]}</span>}
    <LoaderCircle className="chat-image-loading worktree-spinner" size={14} />
  </span>;
  return <Modal title={name} compactTitle={caption} className="chat-image-modal" returnFocus={opener} onClose={onClose}
      onKeyDown={event => {
        if (count < 2 || !['ArrowLeft', 'ArrowRight'].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
        event.preventDefault();
        event.stopPropagation();
        change(event.key === 'ArrowLeft' ? -1 : 1);
      }}>
    {count > 1 && <div className="chat-image-navigation" aria-label="Images in this message">
      <button type="button" aria-label="Previous image" aria-disabled={index === 0} onClick={() => change(-1)}><ChevronLeft size={16} /></button>
      <span role="status">{index + 1} of {count}</span>
      <button type="button" aria-label="Next image" aria-disabled={index === count - 1} onClick={() => change(1)}><ChevronRight size={16} /></button>
    </div>}
    <ImageSurface key={sourceKey ?? name} name={name} {...actions} />
  </Modal>;
}

function ImageSurface({ name, src, previewOnly, loadOriginal, onSave, onCopy, fileActions, saveLabel = 'Save As' }: ImageActions & { name: string }) {
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const openingSource = useRef({ src, previewOnly });
  const originalNeeded = useRef(!!loadOriginal && (!src || !!previewOnly));
  const [loadingOriginal, setLoadingOriginal] = useState(originalNeeded.current);
  const [resolved, setResolved] = useState('');
  const [imageError, setImageError] = useState(false);
  const drag = useRef<{ x: number; y: number; left: number; top: number }>(null);
  const task = useRef<AbortController>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const restoreSaveFocus = useRef(false);
  const readOriginal = useRef(loadOriginal);
  readOriginal.current = loadOriginal;

  useEffect(() => {
    if ((!originalNeeded.current && !retry) || !readOriginal.current) return;
    const controller = new AbortController();
    const image = new Image();
    setLoadingOriginal(true); setFailed(false); setNotice('');
    void readOriginal.current(controller.signal).then(async url => {
      controller.signal.throwIfAborted();
      image.src = url;
      await image.decode();
      if (!controller.signal.aborted) { setResolved(url); setImageError(false); }
    }).catch(error => {
      if (!controller.signal.aborted) { setNotice(errorText(error)); setFailed(true); }
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingOriginal(false);
    });
    return () => { controller.abort(); image.removeAttribute('src'); };
  }, [retry]);
  useEffect(() => () => task.current?.abort(), []);
  useEffect(() => {
    if (!busy && !fileActions && restoreSaveFocus.current) {
      restoreSaveFocus.current = false;
      saveButton.current?.focus();
    }
  }, [busy, fileActions]);
  const changeZoom = (amount: number) => {
    setZoom(value => Math.max(1, Math.min(4, value + amount)));
  };
  async function exportImage(action: (signal: AbortSignal) => Promise<boolean | void>, success: string) {
    const controller = new AbortController();
    task.current = controller;
    setNotice(''); setBusy(true);
    try {
      const completed = await action(controller.signal);
      if (!controller.signal.aborted && completed !== false) setNotice(success);
    } catch (error) {
      if (!controller.signal.aborted) setNotice(errorText(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function runFileAction(action: 'menu' | 'drag', button: HTMLButtonElement) {
    if (busy || loadingOriginal || !fileActions) return;
    void exportImage(async signal => {
      if (!await fileActions.run(action, signal) && !signal.aborted) {
        restoreSaveFocus.current = document.activeElement === button || document.activeElement === document.body;
        throw Error(fileActions.unavailableMessage);
      }
    }, '');
  }
  const showingOpeningSource = loadingOriginal || failed;
  const source = resolved || (showingOpeningSource ? openingSource.current.src : src);
  const isThumbnail = !resolved && (showingOpeningSource ? openingSource.current.previewOnly : previewOnly);
  const working = busy || loadingOriginal;
  return <>
    <div className="chat-image-tools" role="group" aria-label="Image actions">
      <button type="button" aria-label="Zoom out" disabled={zoom === 1} onClick={() => changeZoom(-.25)}><Minus size={14} /></button>
      <button type="button" aria-label="Reset zoom" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
      <button type="button" aria-label="Zoom in" disabled={working || zoom === 4} onClick={() => changeZoom(.25)}><Plus size={14} /></button>
      {onCopy && <button type="button" disabled={working} onClick={() => void exportImage(onCopy, 'Image copied.')}><Copy size={14} />Copy image</button>}
      {fileActions && <button type="button" aria-disabled={working} aria-label={`File actions for ${name}`} aria-haspopup="menu"
        title="File actions" draggable={!working}
        onClick={event => runFileAction('menu', event.currentTarget)}
        onDragStart={event => { event.preventDefault(); runFileAction('drag', event.currentTarget); }}><Ellipsis size={15} /></button>}
      {onSave && <button ref={saveButton} type="button" disabled={working} onClick={() => void exportImage(onSave, 'File saved.')}><Download size={14} />{saveLabel}</button>}
    </div>
    <span className="sr-only" role="status">{loadingOriginal ? 'Loading full-resolution image…' : ''}</span>
    <div className={`chat-image-stage${zoom > 1 ? ' is-zoomed' : ''}`}
      data-loading={loadingOriginal || undefined}
      aria-label={zoom > 1 ? 'Zoomed image. Drag or scroll to pan.' : undefined} tabIndex={zoom > 1 ? 0 : undefined}
      onPointerDown={event => {
        if (event.button !== 0 || zoom === 1) return;
        const viewport = event.currentTarget;
        drag.current = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
        viewport.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (!start) return;
        event.currentTarget.scrollLeft = start.left + start.x - event.clientX;
        event.currentTarget.scrollTop = start.top + start.y - event.clientY;
      }}
      onLostPointerCapture={() => { drag.current = null; }}>
      {source && !imageError ? <img src={source} alt={name} title={name} draggable={false}
        className={isThumbnail ? 'is-thumbnail' : undefined}
        style={{ zoom }} onError={() => {
          setImageError(true);
          if (!loadingOriginal) setNotice('This image could not be displayed.');
        }} />
        : <div className="chat-image-empty">{loadingOriginal ? 'Loading image…' : 'Preview unavailable'}</div>}
    </div>
    {(busy || notice) && <div className="chat-image-notice" role="status">
      <span>{busy ? 'Working…' : notice}</span>
      {(failed || imageError) && loadOriginal && !working && <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button>}
    </div>}
  </>;
}
