import { useEffect, useRef, useState, type ReactNode } from 'react';

/** `persistent` keeps the panel open through outside clicks, focus changes and Escape. Only the `close` callback given to a function child or the trigger closes it. */
export function Popover({ label, trigger, children, className = '', showTooltip = false, persistent = false, open: controlled, onOpenChange }: {
  label: string; trigger: ReactNode; children: ReactNode | ((close: () => void) => ReactNode); className?: string; showTooltip?: boolean; persistent?: boolean;
  /** Controlled open state, for a panel that a shortcut can also toggle. */
  open?: boolean; onOpenChange?: (open: boolean) => void;
}) {
  const [uncontrolled, setUncontrolled] = useState(false);
  const open = controlled ?? uncontrolled;
  const setOpen = (next: boolean | ((value: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(open) : next;
    if (controlled === undefined) setUncontrolled(value);
    onOpenChange?.(value);
  };
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open || persistent) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open, persistent]);
  return <div className={`popover ${className}`} ref={root}
    onBlur={event => { if (!persistent && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && open && !persistent) { event.stopPropagation(); setOpen(false); button.current?.focus(); }
    }}>
    <button ref={button} className="popover-trigger" aria-label={label} title={showTooltip ? undefined : label}
      aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(value => !value)}>{trigger}</button>
    {showTooltip && !open && <span className="popover-tooltip" aria-hidden="true">{label}</span>}
    {open && <div className="popover-content" role="dialog" aria-label={label}>{typeof children === 'function' ? children(() => { setOpen(false); button.current?.focus(); }) : children}</div>}
  </div>;
}
