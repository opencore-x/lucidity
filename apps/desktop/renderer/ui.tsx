import { useEffect, useId, useRef, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
export function IconButton({
  label,
  title = label,
  children,
  onClick,
  active = false,
  disabled = false,
  variant = 'plain',
  popup,
}: {
  label: string;
  title?: string;
  children: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  active?: boolean;
  disabled?: boolean;
  variant?: 'plain' | 'toolbar';
  popup?: 'menu';
}) {
  return (
    <button
      className={`icon-button ${variant === 'toolbar' ? 'toolbar-icon-button' : ''} ${active ? 'active' : ''}`}
      title={title}
      aria-label={label}
      aria-haspopup={popup}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
export function Modal({
  title,
  children,
  onClose,
  onEscape = onClose,
  className = '',
  initialFocus,
  returnFocus,
  compactTitle,
  footer,
  onKeyDown,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  onEscape?: () => void;
  className?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  returnFocus?: RefObject<HTMLElement | null>;
  compactTitle?: ReactNode;
  footer?: ReactNode;
  onKeyDown?: (event: KeyboardEvent<HTMLDialogElement>) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdropPress = useRef(false);
  const outside = (dialog: HTMLDialogElement, x: number, y: number) => {
    const bounds = dialog.getBoundingClientRect();
    return x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom;
  };
  useEffect(() => {
    const dialog = ref.current;
    const opener = returnFocus?.current ?? document.activeElement;
    dialog?.showModal();
    // React's autoFocus runs before showModal(), while the input is still hidden.
    initialFocus?.current?.focus();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      className={`modal ${className}`}
      aria-label={compactTitle ? title : undefined}
      aria-labelledby={compactTitle ? undefined : titleId}
      ref={ref}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && event.target instanceof Element && event.target.closest('dialog') === event.currentTarget) {
          event.preventDefault();
          event.stopPropagation();
          onEscape();
        } else onKeyDown?.(event);
      }}
      onPointerDown={event => {
        backdropPress.current = event.button === 0 && event.target === event.currentTarget &&
          outside(event.currentTarget, event.clientX, event.clientY);
      }}
      onPointerCancel={() => { backdropPress.current = false; }}
      onClick={event => {
        const dismiss = backdropPress.current && event.target === event.currentTarget &&
          outside(event.currentTarget, event.clientX, event.clientY);
        backdropPress.current = false;
        if (dismiss) onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onEscape();
      }}
    >
      <header>
        {compactTitle ?? <h2 id={titleId}>{title}</h2>}
        <IconButton label="Close dialog" onClick={onClose}>
          <X size={17} />
        </IconButton>
      </header>
      <div className="modal-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  );
}
