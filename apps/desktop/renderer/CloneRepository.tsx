import { useEffect, useRef, useState } from 'react';
import { GitBranchPlus } from 'lucide-react';
import type { ClonePlan } from '@lucidity/shared';
import { api, errorText } from './api';

/** Clone from GitHub into one of the computer's repository folders, showing the destination first. */
export function CloneRepository({ onCloned }: { onCloned: (workspaceId?: string) => void }) {
  const [source, setSource] = useState(''), [plan, setPlan] = useState<ClonePlan>();
  const [busy, setBusy] = useState<'' | 'checking' | 'cloning'>(''), [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const check = async (root?: string) => {
    if (!source.trim()) return;
    setBusy('checking'); setError('');
    try {
      const result = await api.request('cloneRepository', { source: source.trim(), plan: true, ...(root ? { root } : {}) });
      if (alive.current) setPlan(result.plan);
    } catch (cause) { if (alive.current) { setPlan(undefined); setError(errorText(cause)); } }
    finally { if (alive.current) setBusy(''); }
  };
  const clone = async () => {
    if (!plan?.root) return;
    setBusy('cloning'); setError('');
    try {
      const result = await api.request('cloneRepository', { source: source.trim(), root: plan.root });
      if (alive.current) onCloned(result.workspaceId);
    } catch (cause) { if (alive.current) setError(errorText(cause)); }
    finally { if (alive.current) setBusy(''); }
  };
  return <form className="repository-clone" onSubmit={event => { event.preventDefault(); void (plan ? clone() : check()); }}>
    <label htmlFor="repository-clone-source">Clone from GitHub</label>
    <div className="repository-clone-row">
      <input id="repository-clone-source" placeholder="owner/name or git URL" value={source} disabled={!!busy}
        onChange={event => { setSource(event.target.value); setPlan(undefined); setError(''); }} />
      {!plan && <button type="submit" className="quiet-button" disabled={!source.trim() || !!busy}>
        <GitBranchPlus size={16} />{busy === 'checking' ? 'Checking…' : 'Continue'}</button>}
    </div>
    {plan && <>
      {plan.roots.length > 1 || !plan.root
        ? <label className="repository-clone-root">Folder
            <select value={plan.root ?? ''} disabled={!!busy} onChange={event => void check(event.target.value || undefined)}>
              {!plan.root && <option value="">Choose a folder</option>}
              {plan.roots.map(root => <option key={root} value={root}>{root}</option>)}
            </select>
          </label>
        : null}
      {plan.destination && <p className="repository-clone-destination">Clones into <code>{plan.destination}</code></p>}
      <div className="modal-actions">
        <button type="button" className="quiet-button" disabled={!!busy} onClick={() => setPlan(undefined)}>Back</button>
        <button type="submit" className="primary-button" disabled={!plan.root || !!busy}>{busy === 'cloning' ? 'Cloning…' : 'Clone'}</button>
      </div>
    </>}
    {error && <p role="alert">{error}</p>}
  </form>;
}
