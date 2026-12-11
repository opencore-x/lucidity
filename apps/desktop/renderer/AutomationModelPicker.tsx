import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { WorkspaceModelPreferences } from '@lucidity/shared';
import { AUTOMATION_EFFORTS, AUTOMATION_MODELS } from '../src/automationChat';

/** The Automations panel's model and effort, styled like code chat's model button. Opens upward inside the composer. */
export function AutomationModelPicker({ value, onChange, disabled }: {
  value: WorkspaceModelPreferences; onChange: (value: WorkspaceModelPreferences) => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  const label = AUTOMATION_MODELS.find(option => option.provider === value.provider && option.model === value.model)?.label ?? value.model;
  const choose = (next: WorkspaceModelPreferences) => { onChange(next); setOpen(false); button.current?.focus(); };
  return <div className="automation-model" ref={root} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); button.current?.focus(); }
  }}>
    <button ref={button} type="button" className="mode-button automation-model-button" aria-label="Model and effort" aria-haspopup="menu"
      aria-expanded={open} title="Model and effort" disabled={disabled} onClick={() => setOpen(value => !value)}>
      <span>{label}</span><span className="model-effort">{value.effort}</span><ChevronDown size={11} aria-hidden="true" />
    </button>
    {open && <div className="automation-model-menu" role="menu" aria-label="Model and effort">
      <small>Model</small>
      {AUTOMATION_MODELS.map(option => {
        const checked = option.provider === value.provider && option.model === value.model;
        return <button key={option.model} type="button" role="menuitemradio" aria-checked={checked}
          onClick={() => choose({ ...value, provider: option.provider, model: option.model })}>
          {option.label}{checked && <Check size={13} aria-hidden="true" />}
        </button>;
      })}
      <small>Effort</small>
      {AUTOMATION_EFFORTS.map(effort => <button key={effort} type="button" role="menuitemradio" aria-checked={value.effort === effort}
        onClick={() => choose({ ...value, effort })}>
        <span className="automation-model-effort">{effort}</span>{value.effort === effort && <Check size={13} aria-hidden="true" />}
      </button>)}
    </div>}
  </div>;
}
