import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { Requests, Workspace } from '../src/protocol';

type Mode = Requests['setOrchestrationMode']['input']['mode'];
const modes = ['orchestrator', 'direct'] as const;
const labels = { orchestrator: 'Orchestrator', direct: 'Direct Agent', worker: 'Worker' };

export function ComposerOrchestration({ mode, canChange, disabled, saving, onChange }: {
  mode: NonNullable<Workspace['orchestrationMode']>;
  canChange?: boolean;
  disabled: boolean;
  saving: boolean;
  onChange: (mode: Mode) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const firstFocus = useRef(0);
  const id = useId();
  const editable = mode !== 'worker' && canChange;
  const expanded = !!editable && !disabled && open;
  useLayoutEffect(() => {
    if (expanded) items.current[firstFocus.current]?.focus();
  }, [expanded]);
  useEffect(() => {
    if (!expanded) {
      setOpen(false);
      return;
    }
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [expanded]);
  const show = (index: number) => {
    if (disabled) return;
    firstFocus.current = index;
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const label = labels[mode];
  if (!editable) return <span className="composer-orchestration-label">{label}</span>;
  return <div className="composer-orchestration" ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button ref={trigger} type="button" className="composer-orchestration-label" aria-label={`Agent mode: ${label}`}
      aria-haspopup="menu" aria-expanded={expanded} aria-controls={expanded ? id : undefined}
      aria-disabled={disabled || undefined} aria-busy={saving || undefined}
      onClick={() => expanded ? close() : show(mode === 'direct' ? 1 : 0)}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        show(event.key === 'ArrowDown' ? 0 : 1);
      }}>
      {label}<ChevronDown size={12} aria-hidden="true" />
    </button>
    {expanded && <div id={id} className="composer-orchestration-menu" role="menu" aria-label="Agent mode" onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const active = items.current.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? modes.length - 1
          : (active + (event.key === 'ArrowUp' ? -1 : 1) + modes.length) % modes.length;
        items.current[next]?.focus();
      }
    }}>
      {modes.map((option, index) => <button key={option} ref={item => { items.current[index] = item; }}
        type="button" role="menuitemradio" aria-checked={option === mode} tabIndex={-1}
        onClick={() => { close(); if (option !== mode) onChange(option); }}>
        {labels[option]}{option === mode && <Check size={13} aria-hidden="true" />}
      </button>)}
    </div>}
  </div>;
}
