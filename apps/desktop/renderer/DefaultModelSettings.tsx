import { useEffect, useRef, useState, type DragEvent } from 'react';
import { ChevronDown, GripVertical, Layers2, Plus } from 'lucide-react';
import {
  EFFORT_OPTIONS, MODEL_LOADOUT_LIMIT, MODEL_LOADOUT_ROLES, findAgentModel, latestInFamily, loadoutBaseRole, modelSlotKey, slotsForRole,
  type AgentModelOption, type ModelLoadoutRole, type ModelLoadouts, type ModelSlot, type ProviderHealth,
} from '@lucidity/shared';
import { api, errorText } from './api';

type Provider = ModelSlot['provider'];
const providers = { claude: 'Claude', codex: 'Codex' } satisfies Record<Provider, string>;
const providerIds = Object.keys(providers) as Provider[];
const names = { chat: 'Chat & Voice', code: 'Coding', ...MODEL_LOADOUT_ROLES };
const overrides = Object.keys(MODEL_LOADOUT_ROLES) as (keyof typeof MODEL_LOADOUT_ROLES)[];
type Catalogs = Partial<Record<Provider, { models: AgentModelOption[] } | { error: string }>>;
type PickedModel = { provider: Provider; option: AgentModelOption };
type Dragged = { model: PickedModel } | { role: ModelLoadoutRole; index: number };

const firstLetter = (name: string) => name[0]?.toUpperCase() + name.slice(1);
const positions = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];

function providerIssue(health?: ProviderHealth) {
  if (health?.auth === 'login_required') return 'Sign in needed';
  if (health?.allowance === 'exhausted') return 'Usage limit reached';
  return undefined;
}

export function DefaultModelSettings({ computerId, loadouts, health, disabled, onChange }: {
  computerId: string;
  loadouts: ModelLoadouts;
  health?: Partial<Record<Provider, ProviderHealth>>;
  disabled: boolean;
  onChange: (value: ModelLoadouts) => void;
}) {
  const [catalogs, setCatalogs] = useState<Catalogs>({});
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [catalogProvider, setCatalogProvider] = useState<Provider | 'all'>('all');
  const catalogProviders = catalogProvider === 'all' ? providerIds : [catalogProvider];
  const [picked, setPicked] = useState<PickedModel>();
  const [target, setTarget] = useState<ModelLoadoutRole>('chat');
  const [dragged, setDragged] = useState<Dragged>();
  const [hovered, setHovered] = useState('');
  const pendingFocus = useRef<{ role: ModelLoadoutRole; key: string } | undefined>(undefined);
  const slotNodes = useRef(new Map<string, HTMLElement>());
  const slotControlPressed = useRef(false);

  useEffect(() => {
    let current = true;
    setCatalogs({});
    for (const provider of providerIds) {
      void api.request('computerModels', { computerId, provider }).then(
        models => { if (current) setCatalogs(value => ({ ...value, [provider]: { models } })); },
        cause => { if (current) setCatalogs(value => ({ ...value, [provider]: { error: errorText(cause) } })); },
      );
    }
    return () => { current = false; };
  }, [computerId, catalogRevision]);

  useEffect(() => {
    const saved = pendingFocus.current;
    if (!saved) return;
    const node = slotNodes.current.get(`${saved.role}:${saved.key}`);
    if (node) node.focus({ preventScroll: true });
    pendingFocus.current = undefined;
  }, [loadouts]);

  const setSlots = (role: ModelLoadoutRole, slots: ModelSlot[], focus?: ModelSlot) => {
    if (disabled) return;
    pendingFocus.current = focus ? { role, key: modelSlotKey(focus) } : undefined;
    onChange({ ...loadouts, [role]: slots });
  };

  function move(role: ModelLoadoutRole, from: number, to: number) {
    if (disabled || from === to) return;
    const slots = [...slotsForRole(loadouts, role)];
    const [slot] = slots.splice(from, 1);
    if (!slot) return;
    slots.splice(to, 0, slot);
    setSlots(role, slots, slot);
  }

  function assign(role: ModelLoadoutRole, model: PickedModel, index?: number) {
    const slots = [...slotsForRole(loadouts, role)];
    const existing = slots.findIndex(slot => slot.provider === model.provider && slot.selection === 'model' && slot.model === model.option.id);
    if (existing >= 0) {
      if (index !== undefined) move(role, existing, index);
      return;
    }
    if (index === undefined && slots.length >= MODEL_LOADOUT_LIMIT) return;
    const previous = index === undefined ? undefined : slots[index]?.effort;
    const effort = [previous, model.option.defaultEffort, loadoutBaseRole(role) === 'chat' ? 'medium' : 'high']
      .find(value => value && model.option.efforts.includes(value)) ?? 'auto';
    const slot: ModelSlot = { provider: model.provider, selection: 'model', model: model.option.id, effort: effort as ModelSlot['effort'] };
    if (index === undefined) slots.push(slot);
    else slots[index] = slot;
    setSlots(role, slots, slot);
    setPicked(undefined);
  }

  function startDrag(event: DragEvent<HTMLElement>, entry: Dragged) {
    if (disabled) { event.preventDefault(); return; }
    event.dataTransfer.setData('text/plain', 'model');
    event.dataTransfer.effectAllowed = 'copyMove';
    setDragged(entry);
  }

  function finishDrag() {
    setDragged(undefined);
    setHovered('');
  }

  function dropZone(role: ModelLoadoutRole, index?: number) {
    const key = `${role}:${index ?? 'add'}`;
    const canDrop = !disabled && dragged && ('model' in dragged || (dragged.role === role && index !== undefined && dragged.index !== index));
    return {
      'data-drag-over': hovered === key ? true : undefined,
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!canDrop) return;
        if (index === undefined && slotsForRole(loadouts, role).length >= MODEL_LOADOUT_LIMIT) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'model' in dragged ? 'copy' : 'move';
        setHovered(key);
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setHovered(value => value === key ? '' : value);
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (!canDrop) return;
        event.preventDefault();
        if ('model' in dragged) assign(role, dragged.model, index);
        else if (index !== undefined) move(role, dragged.index, index);
        finishDrag();
      },
    };
  }

  function row(role: ModelLoadoutRole) {
    const slots = slotsForRole(loadouts, role);
    const inherited = role !== 'chat' && role !== 'code' && !loadouts[role];
    const restore = () => {
      if (role === 'chat' || role === 'code' || disabled) return;
      const next = { ...loadouts };
      delete next[role];
      onChange(next);
    };
    return <section key={role} id={`loadout-role-${role}`} className="loadout-role" aria-labelledby={`loadout-title-${role}`}>
      <div className="loadout-role-heading">
        <div>
          <h4 id={`loadout-title-${role}`}>{names[role]}</h4>
          {inherited && <span>Uses {names[loadoutBaseRole(role)]}</span>}
        </div>
        {role !== 'chat' && role !== 'code' && !inherited && <button type="button" className="settings-link" disabled={disabled} onClick={restore}>Use loadout defaults</button>}
      </div>
      <ol className="loadout-slots" aria-label={`${names[role]} priority`}>
        {slots.map((slot, index) => {
          const result = catalogs[slot.provider];
          const models = result && 'models' in result ? result.models : undefined;
          const option = models && (slot.selection === 'family' ? latestInFamily(models, slot.model) : findAgentModel(models, slot.model));
          const label = option?.label ?? (slot.selection === 'family' ? firstLetter(slot.model) : slot.model === 'default' ? 'Provider default' : slot.model);
          const issue = providerIssue(health?.[slot.provider]) ?? (models && !option ? 'Model unavailable' : undefined);
          const allowEffort = EFFORT_OPTIONS.filter(value => value.value === 'auto' || value.value === slot.effort || option?.efforts.includes(value.value));
          const key = modelSlotKey(slot);
          return <li key={key} ref={node => {
            const id = `${role}:${key}`;
            if (node) slotNodes.current.set(id, node); else slotNodes.current.delete(id);
          }} className="loadout-slot" data-primary={index === 0 || undefined}
            data-position={index} tabIndex={-1} aria-label={`${positions[index]}, ${providers[slot.provider]}, ${label}`}
            draggable={!disabled && slots.length > 1}
            data-dragging={dragged && 'role' in dragged && dragged.role === role && dragged.index === index || undefined}
            onPointerDownCapture={event => {
              slotControlPressed.current = event.target instanceof Element && !!event.target.closest('select');
            }}
            onDragStart={event => {
              if (slotControlPressed.current || slots.length < 2) { event.preventDefault(); return; }
              startDrag(event, { role, index });
            }}
            onDragEnd={finishDrag}
            {...dropZone(role, index)}>
            <div className="loadout-slot-top">
              <span className="loadout-position">{positions[index]}</span>
              <select value={slot.effort} disabled={disabled} aria-label={`Reasoning effort for ${label} in ${names[role]}`}
                onChange={event => setSlots(role, slots.map((value, i) => i === index
                  ? { ...value, effort: event.target.value as ModelSlot['effort'] } : value))}>
                {allowEffort.map(effort => <option key={effort.value} value={effort.value}>{effort.label}</option>)}
              </select>
            </div>
            <div className="loadout-slot-model-line">
              <div className="loadout-slot-model">
                <strong>{label}</strong>
                <span className="loadout-provider" data-provider={slot.provider}>{providers[slot.provider]}</span>
              </div>
              <select className="loadout-actions" aria-label={`Actions for ${label} in ${names[role]}`} value="" disabled={disabled || (slots.length === 1 && !picked)}
                onChange={event => {
                  switch (event.target.value) {
                    case 'earlier': move(role, index, index - 1); break;
                    case 'later': move(role, index, index + 1); break;
                    case 'replace': if (picked) assign(role, picked, index); break;
                    case 'remove': setSlots(role, slots.filter((_, i) => i !== index), slots[index === 0 ? 1 : index - 1]); break;
                  }
                }}>
                <option value="">Actions</option>
                {index > 0 && <option value="earlier">Move earlier</option>}
                {index < slots.length - 1 && <option value="later">Move later</option>}
                {picked && <option value="replace">Replace with {picked.option.label}</option>}
                {slots.length > 1 && <option value="remove">Remove</option>}
              </select>
            </div>
            {issue && <span className="loadout-unavailable">{issue}</span>}
          </li>;
        })}
        {(picked || dragged && 'model' in dragged) && slots.length < MODEL_LOADOUT_LIMIT &&
          <li className="loadout-drop-slot" {...dropZone(role)}>
            <button type="button" className="quiet-button" disabled={disabled || !picked}
              aria-label={`Add selected model to ${names[role]}`} onClick={() => picked && assign(role, picked)}><Plus size={15} /> Add fallback</button>
          </li>}
      </ol>
    </section>;
  }

  return <section className="loadout-settings" aria-label="Model loadouts">
    <div className="loadout-layout">
      <section className="loadout-catalog" aria-label="Model catalog">
        <div className="loadout-catalog-header">
          <h3>Available models</h3>
          {Object.values(catalogs).some(value => 'error' in value) &&
            <button type="button" className="settings-link" onClick={() => setCatalogRevision(value => value + 1)}>Retry</button>}
        </div>
        <p className="settings-section-description">Select a model to assign it, or drag it to a loadout.</p>
        {picked && <div className="loadout-assign">
          <strong>{picked.option.label}</strong>
          <label>Loadout <select value={target} onChange={event => setTarget(event.target.value as ModelLoadoutRole)}>
            {Object.entries(names).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <button type="button" className="quiet-button" disabled={disabled || slotsForRole(loadouts, target).length >= MODEL_LOADOUT_LIMIT ||
            slotsForRole(loadouts, target).some(slot => slot.provider === picked.provider && slot.selection === 'model' && slot.model === picked.option.id)}
            onClick={() => assign(target, picked)}>Add as fallback</button>
        </div>}
        <div className="loadout-catalog-filter">
          <select aria-label="Filter models by provider" value={catalogProvider}
            onChange={event => setCatalogProvider(event.target.value as Provider | 'all')}>
            <option value="all">All providers</option>
            {providerIds.map(provider => <option key={provider} value={provider}>{providers[provider]}</option>)}
          </select>
        </div>
        <div className="loadout-provider-list" key={catalogProvider}>
          {catalogProviders.map(provider => {
            const result = catalogs[provider];
            const options = result && 'models' in result ? result.models.filter(model => model.id !== 'default') : [];
            const issue = providerIssue(health?.[provider]);
            return <section key={provider} aria-label={providers[provider]} className="loadout-catalog-provider">
              <h4 className="loadout-provider" data-provider={provider}>{providers[provider]}</h4>
              {issue && <p className="loadout-unavailable">{issue}</p>}
              {!result ? <p role="status">Loading models…</p>
                : 'error' in result ? <p role="status">{result.error}</p>
                  : !options.length && <p>No models available.</p>}
              {options.length > 0 && <ul>{options.map(option => {
                const active = picked?.provider === provider && picked.option.id === option.id;
                return <li key={option.id}><button type="button" aria-pressed={active} disabled={disabled} draggable={!disabled}
                  aria-label={`Select ${providers[provider]} ${option.label}`}
                  onDragStart={event => startDrag(event, { model: { provider, option } })}
                  onDragEnd={finishDrag} onClick={() => setPicked(active ? undefined : { provider, option })}>
                  <span>{option.label}</span><GripVertical size={14} aria-hidden="true" />
                </button></li>;
              })}</ul>}
            </section>;
          })}
        </div>
      </section>
      <div className="loadout-rows">
        <h3>Loadouts</h3>
        {row('chat')}{row('code')}
        <details className="loadout-overrides" open={overrides.includes(target as keyof typeof MODEL_LOADOUT_ROLES) || undefined}>
          <summary><Layers2 size={16} aria-hidden="true" /> Lucidity roles <ChevronDown size={16} aria-hidden="true" /></summary>
          {overrides.map(row)}
          <p className="settings-section-description">Activity summaries use the model in their coding conversation.</p>
        </details>
      </div>
    </div>
  </section>;
}
