import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Popover({ label, trigger, children, className = '', showTooltip = false }: {
  label: string; trigger: ReactNode; children: ReactNode | ((close: () => void) => ReactNode); className?: string; showTooltip?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  return <div className={`popover ${className}`} ref={root}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); button.current?.focus(); }
    }}>
    <button ref={button} className="popover-trigger" aria-label={label} title={showTooltip ? undefined : label}
      aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(value => !value)}>{trigger}</button>
    {showTooltip && !open && <span className="popover-tooltip" aria-hidden="true">{label}</span>}
    {open && <div className="popover-content" role="dialog" aria-label={label}>{typeof children === 'function' ? children(() => { setOpen(false); button.current?.focus(); }) : children}</div>}
  </div>;
}
