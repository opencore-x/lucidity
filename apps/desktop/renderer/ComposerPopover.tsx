import { ComposerToolButton } from './ComposerToolButton';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ThinkingOrb } from './ThinkingOrb';

interface Props {
  open: boolean;
  onOpenChange(open: boolean): void;
  loading: boolean;
  icon: ReactNode;
  label: string;
  loadingLabel: string;
  triggerClassName: string;
  panelClassName?: string;
  panelLabel: string;
  children: ReactNode;
}

export function ComposerPopover({ open, onOpenChange, loading, icon, label, loadingLabel,
  triggerClassName, panelClassName, panelLabel, children }: Props) {
  const showPanel = open && !loading;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [position, setPosition] = useState({ left: 12, bottom: 60, width: 320, maxHeight: 400 });
  useLayoutEffect(() => {
    const button = trigger.current;
    if (!open || !button) return;
    const place = () => {
      const rect = button.getBoundingClientRect();
      const width = Math.min(320, window.innerWidth - 24);
      setPosition({ left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        bottom: window.innerHeight - rect.top + 8, width, maxHeight: Math.max(0, Math.min(400, rect.top - 20)) });
    };
    place();
    const observer = new ResizeObserver(place);
    if (button.parentElement) observer.observe(button.parentElement);
    window.addEventListener('resize', place);
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !button.contains(target)) onOpenChange(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
      button.focus();
    };
    document.addEventListener('keydown', escape, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, onOpenChange]);
  useLayoutEffect(() => { if (showPanel) panel.current?.focus(); }, [showPanel]);
  return <>
    <ComposerToolButton ref={trigger} className={`icon-button ${triggerClassName} ${open ? 'active' : ''}`}
      aria-label={label} aria-description={loading ? loadingLabel : undefined} aria-busy={loading}
      aria-expanded={showPanel} aria-controls={showPanel ? id : undefined} aria-haspopup="dialog" onClick={() => onOpenChange(!open)}>
      {loading ? <ThinkingOrb state="searching" size={20} /> : icon}
    </ComposerToolButton>
    {showPanel && createPortal(
      <div ref={panel} id={id} className={['composer-popover', panelClassName].filter(Boolean).join(' ')}
        role="dialog" tabIndex={-1} aria-label={panelLabel} style={position}>{children}</div>,
      document.body,
    )}
  </>;
}
