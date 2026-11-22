import { reconcilePlanDraft } from './planDraft';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Circle, CircleDot, Pause, Pencil, Plus, Trash2 } from 'lucide-react';
import type { PlanItem, PlanUpdate, WorktreePlan as Plan } from '@lucidity/shared';
import { api, errorText } from './api';
import { IconButton, Modal } from './ui';

const labels: Record<PlanItem['status'], string> = { planned: 'Planned', working: 'Working', waiting: 'Waiting for you', blocked: 'Blocked', complete: 'Complete' };
export function WorktreePlan({ plan, workspaceId, scopeKey, writable, onSaved }: {
  plan: Plan; workspaceId: string; scopeKey: string; writable: boolean; onSaved: (plan: Plan) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const listId = useId();
  const complete = plan.items.filter(i => i.status === 'complete').length;
  const current = plan.items.find(i => i.status === 'working') ?? plan.items.find(i => i.status !== 'complete');
  const preview = plan.items.filter(i => i.status !== 'complete').slice(0, 4);
  if (current && !preview.includes(current)) preview[preview.length - 1] = current;
  const items = expanded ? plan.items : plan.retired ? [] : preview;
  const shown = items.length ? items : !plan.retired && complete === plan.items.length ? plan.items.slice(-2) : [];
  return <section className={`worktree-plan${plan.retired ? ' is-retired' : ''}`} aria-label="Plan">
    <header><span className="plan-label">Plan</span><span className="plan-count">{plan.retired ? 'Retired' : `${complete} of ${plan.items.length}`}</span>
      {writable && <IconButton label="Edit plan" onClick={() => setEditing(true)}><Pencil size={13} /></IconButton>}
    </header>
    <h3>{plan.title}</h3>
    <ol id={listId}>{shown.map(item => {
      const Icon = item.status === 'complete' ? Check : item.status === 'working' ? CircleDot : item.status === 'waiting' ? Pause : Circle;
      return <li key={item.id} className={`plan-item is-${item.status}`} aria-current={!plan.retired && current?.id === item.id ? 'step' : undefined}>
        <Icon size={14} aria-hidden="true" />
        <div><span>{item.text}</span><div className="plan-item-meta"><small>{labels[item.status]}</small>
          {item.evidence && <details><summary>Evidence</summary><p>{item.evidence}</p></details>}
          </div>
        </div>
      </li>;
    })}</ol>
    {(plan.items.length > shown.length || expanded) && <button className="activity-read-more" aria-expanded={expanded} aria-controls={listId}
      onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : `Show all ${plan.items.length} steps`}</button>}
    {editing && <PlanEditor plan={plan} workspaceId={workspaceId} draftKey={`lucidity.plan-draft:${scopeKey}`} writable={writable} close={() => setEditing(false)} saved={onSaved} />}
  </section>;
}

function PlanEditor({ plan, workspaceId, draftKey, writable, close, saved }: {
  plan: Plan; workspaceId: string; draftKey: string; writable: boolean; close: () => void; saved: (plan: Plan) => void;
}) {
  const [recovered] = useState(() => {
    try {
      const value = JSON.parse(localStorage.getItem(draftKey) ?? 'null');
      if (value && value.base?.revision && typeof value.title === 'string' && Array.isArray(value.items) &&
          value.items.every((i: PlanItem) => typeof i.id === 'string' && typeof i.text === 'string' && i.status in labels)) return value as {
        base: Plan; title: string; items: PlanItem[]; retired: boolean; pending?: { signature: string; update: PlanUpdate };
      };
    } catch { /* An unavailable draft store must not prevent editing. */ }
    return undefined;
  });
  const [base, setBase] = useState(recovered?.base ?? plan);
  const [title, setTitle] = useState(recovered?.title ?? plan.title);
  const [items, setItems] = useState(recovered?.items ?? plan.items);
  const [retired, setRetired] = useState(recovered?.retired ?? plan.retired);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<{ signature: string; update: PlanUpdate } | undefined>(recovered?.pending);
  const persist = () => { try { localStorage.setItem(draftKey, JSON.stringify({ base, title, items, retired, pending: pending.current })); } catch { /* Keep the open draft. */ } };
  const discard = () => { try { localStorage.removeItem(draftKey); } catch { /* Storage may be unavailable. */ } close(); };
  useEffect(persist, [base, title, items, retired, draftKey]);
  const changed = base.revision !== plan.revision;
  const change = (id: string, patch: Partial<PlanItem>) => setItems(rows => rows.map(row => row.id === id ? { ...row, ...patch } : row));
  const move = (index: number, direction: number) => setItems(rows => {
    const next = [...rows]; [next[index], next[index + direction]] = [next[index + direction]!, next[index]!]; return next;
  });
  const save = async () => {
    if (busy || !writable || changed) return;
    const upsert = items.filter(i => JSON.stringify(i) !== JSON.stringify(base.items.find(old => old.id === i.id)));
    const delta = { revision: base.revision, title, retired, upsert,
      remove: base.items.filter(i => !items.some(next => next.id === i.id)).map(i => i.id), order: items.map(i => i.id) };
    const signature = JSON.stringify(delta);
    const update = pending.current?.signature === signature ? pending.current.update : { ...delta, mutationId: crypto.randomUUID() };
    pending.current = { signature, update };
    persist(); setBusy(true); setError('');
    try { const result = await api.request('updateWorktreePlan', { workspaceId, update }); saved(result); discard(); }
    catch (cause) {
      setError(`${errorText(cause)} Your edits are still here; they have not been confirmed saved.`);
      // Recover a missed revision push without replaying an uncertain write.
      try {
        if (!errorText(cause).includes('Plan changed')) return;
        const current = await api.request('conversationOverview', { workspaceId });
        if (current.plan && current.plan.revision > plan.revision) saved(current.plan);
      } catch { /* Keep the draft and original save error available for retry. */ }
    }
    finally { setBusy(false); }
  };
  return <Modal title="Edit plan" onClose={() => { if (!busy) close(); }} className="plan-editor">
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      {recovered && <p role="status">Your unfinished edits were restored.</p>}
      <label>Title<input value={title} maxLength={120} required disabled={busy} onChange={e => setTitle(e.target.value)} /></label>
      <div className="plan-editor-items">{items.map((item, index) => <fieldset key={item.id} disabled={busy}>
        <legend>Step {index + 1}</legend>
        <label>Step<input value={item.text} maxLength={240} required onChange={e => change(item.id, { text: e.target.value })} /></label>
        <div className="plan-editor-row"><label>Status<select value={item.status} onChange={e => change(item.id, { status: e.target.value as PlanItem['status'], evidence: undefined })}>
          {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
          <div className="plan-step-actions"><button type="button" className="icon-button" aria-label={`Move step ${index + 1} up`} disabled={index === 0 || busy} onClick={() => move(index, -1)}><ArrowUp size={14} /></button>
          <button type="button" className="icon-button" aria-label={`Move step ${index + 1} down`} disabled={index === items.length - 1 || busy} onClick={() => move(index, 1)}><ArrowDown size={14} /></button>
          <button type="button" className="icon-button" aria-label={`Remove step ${index + 1}`} disabled={items.length === 1 || busy} onClick={() => setItems(rows => rows.filter(i => i.id !== item.id))}><Trash2 size={14} /></button></div>
        </div>
        {item.status === 'complete' && <label>Evidence (optional)<textarea value={item.evidence ?? ''} maxLength={1200} onChange={e => change(item.id, { evidence: e.target.value })} /></label>}
      </fieldset>)}</div>
      <button type="button" className="quiet-button" disabled={busy || items.length === 40} onClick={() => setItems(rows => [...rows, { id: crypto.randomUUID(), text: '', status: 'planned' }])}><Plus size={14} /> Add step</button>
      <label className="plan-retire"><input type="checkbox" checked={retired} disabled={busy} onChange={e => setRetired(e.target.checked)} />Retire plan (keep its steps)</label>
      {changed && <div role="alert" className="plan-conflict"><p>The saved plan changed while you were editing. Your draft is kept.</p>
        <details><summary>Review latest saved plan</summary><strong>{plan.title}</strong><ol>{plan.items.map(i => <li key={i.id}>{i.text} · {labels[i.status]}</li>)}</ol></details>
        <button type="button" onClick={() => {
          const next = reconcilePlanDraft(base, { title, items, retired }, plan);
          setItems(next.items); setTitle(next.title); setRetired(next.retired);
          setBase(plan); pending.current = undefined; setError(''); }}>Apply my edits to latest</button>
      </div>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {!writable && <p role="status">Reconnect with control of this computer to save. Your draft is kept.</p>}
      <footer><button type="button" disabled={busy} onClick={discard}>Discard edits</button><button type="submit" disabled={busy || !writable || changed || !title.trim() || items.some(i => !i.text.trim())}>{busy ? 'Saving…' : error ? 'Retry save' : 'Save plan'}</button></footer>
    </form>
  </Modal>;
}
