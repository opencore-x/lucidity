import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ArrowLeft, Check, ChevronRight, Search, UsersRound, X } from 'lucide-react';
import { GROUP_CHAT_LIMIT, HandleSchema, type ParticipantIdentity } from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import type { ChatRequests } from '../src/chatService';
import { api, errorText } from './api';
import { PersonAvatar } from './PersonButton';
import { IconButton, Modal } from './ui';
import './newChat.css';

type Connections = ChatRequests['chatConnections']['output'];
type Lookup = { handle: string; person: ParticipantIdentity | null; error?: string };
const matchingPerson = (person: ParticipantIdentity, query: string) => {
  const needle = query.trim().toLocaleLowerCase();
  const handle = person.handle?.toLowerCase() ?? '';
  return needle.startsWith('@') ? handle.includes(needle.slice(1))
    : needle.split(/\s+/).every(token => `${person.name.toLocaleLowerCase()} ${handle}`.includes(token));
};

function PersonLabel({ person }: { person: ParticipantIdentity }) {
  return <><PersonAvatar person={person} /><span className="new-chat-person"><strong>{person.name}</strong>{person.handle && <small>@{person.handle}</small>}</span></>;
}

export function NewChat({ onClose, onOpen, onProfile, opener }: {
  onClose: () => void;
  onOpen: (id: string) => Promise<void>;
  onProfile: (person: ParticipantIdentity) => void;
  opener: RefObject<HTMLElement | null>;
}) {
  const [contacts, setContacts] = useState<Connections>();
  const [incoming, setIncoming] = useState<Connections>([]), [outgoing, setOutgoing] = useState<Connections>([]);
  const [blocks, setBlocks] = useState<ChatRequests['chatBlocks']['output']>([]);
  const [revision, refresh] = useState(0), [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState(''), [groupQuery, setGroupQuery] = useState('');
  const [group, setGroup] = useState(false), [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [creationId] = useState(uuidv7);
  const [busy, setBusy] = useState(false), [actionError, setActionError] = useState('');
  const [lookup, setLookup] = useState<Lookup>();
  const mounted = useRef(false), mutation = useRef(false);
  const search = useRef<HTMLInputElement>(null), results = useRef<HTMLDivElement>(null);
  const groupForm = useId();

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let current = true;
    setLoadError('');
    void Promise.all([api.request('chatConnections', { kind: 'accepted' }), api.request('chatConnections', { kind: 'pending' }), api.request('chatConnections', { kind: 'outgoing' }), api.request('chatBlocks', undefined)])
      .then(([accepted, pending, sent, blocked]) => {
        if (current) { setContacts(accepted); setIncoming(pending); setOutgoing(sent); setBlocks(blocked); }
      }).catch(cause => { if (current) setLoadError(errorText(cause)); });
    return () => { current = false; };
  }, [revision]);

  const term = group ? groupQuery : query;
  const parsed = HandleSchema.safeParse(term);
  const visible = contacts?.filter(row => matchingPerson(row.user, term)) ?? [];
  if (parsed.success) {
    const exact = visible.findIndex(row => row.user.handle === parsed.data);
    if (exact > 0) visible.unshift(...visible.splice(exact, 1));
  }
  const shownIncoming = incoming.filter(row => matchingPerson(row.user, query));
  const shownOutgoing = outgoing.filter(row => matchingPerson(row.user, query));
  const shownBlocks = blocks.filter(row => [row.name, row.handle, row.handle && `@${row.handle}`].some(value => value?.toLowerCase().includes(query.trim().toLowerCase())) || !query.trim());
  const handle = !group && contacts && parsed.success && !visible.some(row => row.user.handle === parsed.data)
    && !shownIncoming.some(row => row.user.handle === parsed.data) && !shownOutgoing.some(row => row.user.handle === parsed.data)
    ? parsed.data : undefined;
  useEffect(() => {
    if (!handle) return;
    let current = true;
    const timer = setTimeout(() => {
      void api.request('chatFindPerson', { handle }).then(person => {
        if (current) setLookup({ handle, person });
      }, cause => { if (current) setLookup({ handle, person: null, error: errorText(cause) }); });
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [handle, query, revision]);
  useLayoutEffect(() => { if (!busy) search.current?.focus(); }, [group, busy]);

  const resolved = handle && lookup?.handle === handle ? lookup : undefined;
  const act = async (action: () => Promise<void>) => {
    if (mutation.current) return;
    mutation.current = true; setBusy(true); setActionError('');
    try { await action(); if (mounted.current) refresh(value => value + 1); }
    catch (cause) { if (mounted.current) setActionError(errorText(cause)); }
    finally { mutation.current = false; if (mounted.current) setBusy(false); }
  };
  const available = selected.filter(id => contacts?.some(row => row.user.id === id));
  const close = () => { if (!mutation.current) onClose(); };
  const changeMode = (next: boolean) => {
    if (mutation.current) return;
    setLookup(undefined); setActionError(''); setGroup(next);
    if (results.current) results.current.scrollTop = 0;
  };
  const open = (person: ParticipantIdentity) => {
    const { handle } = person;
    if (!handle) { onProfile(person); return; }
    void act(async () => {
      const conversation = await api.request('chatOpen', { handle });
      if (mounted.current) await onOpen(conversation.id);
    });
  };
  const onNavigate = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter')) return;
    const rows = Array.from(results.current?.querySelectorAll<HTMLButtonElement>('[data-chat-result]:enabled') ?? []);
    if (event.target === search.current) {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (term.trim()) rows[0]?.click();
      } else if (rows.length) {
        event.preventDefault();
        (event.key === 'ArrowDown' ? rows[0] : rows.at(-1))?.focus();
      }
      return;
    }
    const index = rows.indexOf(event.target as HTMLButtonElement);
    if (index < 0 || event.key === 'Enter') return;
    event.preventDefault();
    const next = rows[index + (event.key === 'ArrowDown' ? 1 : -1)];
    (next ?? search.current)?.focus();
  };

  const title = group ? 'New group chat' : 'New chat';
  const pickerEmpty = !visible.length && (group || !shownIncoming.length && !shownOutgoing.length && !shownBlocks.length && !resolved?.person);
  return <Modal title={title} className="new-chat-dialog" initialFocus={search} returnFocus={opener} onClose={close}
    onEscape={group ? () => changeMode(false) : close}
    compactTitle={<div className="new-chat-title">{group && <IconButton label="Back to new chat" disabled={busy} onClick={() => changeMode(false)}><ArrowLeft size={16} /></IconButton>}<h2>{title}</h2></div>}
    footer={group && <><div className="new-chat-selection" aria-live="polite">{available.length ? `${available.length} selected` : 'Choose at least two contacts'}</div>
      {available.length > 0 && <button type="button" className="new-chat-secondary" disabled={busy} onClick={() => { setSelected([]); search.current?.focus(); }}>Clear selection</button>}
      <button type="submit" form={groupForm} className="new-chat-submit" disabled={busy || available.length < 2 || available.length >= GROUP_CHAT_LIMIT}>{busy ? 'Creating…' : 'Start group'}</button></>}>
    <div className="new-chat-content" onKeyDown={onNavigate}>
      {group && <form id={groupForm} className="new-chat-group-name" onSubmit={event => {
        event.preventDefault();
        if (available.length < 2 || available.length >= GROUP_CHAT_LIMIT) return;
        void act(async () => {
          const chat = await api.request('chatCreateGroup', { id: creationId, title: name.trim(), memberIds: available });
          if (mounted.current) await onOpen(chat.id);
        });
      }}><label>Group name <small>Optional</small><input value={name} onChange={event => setName(event.target.value)} placeholder="Use the members’ names" maxLength={120} disabled={busy} /></label></form>}
      <div className="new-chat-search"><Search size={16} aria-hidden="true" />
        <input id="new-chat-search" ref={search} aria-label="Search by name or @handle" placeholder="Search by name or @handle" type="text" value={term} disabled={busy}
          autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={event => {
            if (group) setGroupQuery(event.target.value);
            else { setQuery(event.target.value); setLookup(undefined); }
            if (results.current) results.current.scrollTop = 0;
          }} />
        {term && <IconButton label="Clear search" disabled={busy} onClick={() => { if (group) setGroupQuery(''); else { setQuery(''); setLookup(undefined); } search.current?.focus(); }}><X size={14} /></IconButton>}
      </div>
      {!group && <button type="button" className="new-chat-row new-chat-group-action" onClick={() => changeMode(true)} disabled={busy}>
        <span className="new-chat-group-icon"><UsersRound size={17} aria-hidden="true" /></span><strong>New group</strong><ChevronRight size={15} aria-hidden="true" />
      </button>}
      {(loadError || actionError) && <div className="chat-error new-chat-error" role="alert">{actionError || loadError}{loadError && <button onClick={() => { search.current?.focus(); refresh(value => value + 1); }}>Retry contacts</button>}</div>}
      <div className="new-chat-results" ref={results}>
        {(!contacts && !loadError) && <p role="status">Loading contacts…</p>}
        {visible.length > 0 && <section><h3>Contacts</h3>{visible.map(({ user }) => {
          const checked = available.includes(user.id);
          return <button type="button" className="new-chat-row" data-chat-result key={user.id} aria-pressed={group ? checked : undefined}
            disabled={busy || (group && !checked && available.length >= GROUP_CHAT_LIMIT - 1)}
            onClick={() => { if (group) setSelected(current => checked ? current.filter(id => id !== user.id) : [...current, user.id]); else open(user); }}>
            <PersonLabel person={user} />{group && <span className="new-chat-checkbox" aria-hidden="true">{checked && <Check size={13} />}</span>}
          </button>;
        })}</section>}
        {handle && !resolved && <p role="status">Looking up @{handle}…</p>}
        {resolved?.error && <div className="chat-error" role="alert">{resolved.error}<button onClick={() => { search.current?.focus(); setLookup(undefined); refresh(value => value + 1); }}>Retry search</button></div>}
        {resolved?.person && <section><h3>People</h3><button type="button" className="new-chat-row" data-chat-result onClick={() => onProfile(resolved.person!)} disabled={busy}><PersonLabel person={resolved.person} /><ChevronRight size={15} aria-hidden="true" /></button></section>}
        {contacts && pickerEmpty && (!handle || resolved && !resolved.error) && <p role="status">{term.trim() ? 'No matching people.' : group ? 'Connect with people to start a group.' : 'Search by @handle to connect with someone.'}</p>}
        {!group && shownIncoming.length > 0 && <section><h3>Connection requests</h3>{shownIncoming.map(row => <div className="new-chat-connection" key={row.id}>
          <button type="button" className="new-chat-row" data-chat-result onClick={() => onProfile(row.user)} disabled={busy}><PersonLabel person={row.user} /></button>
          <button type="button" className="new-chat-secondary" disabled={busy} onClick={() => void act(async () => { await api.request('chatAccept', { id: row.id }); })}>Accept</button>
          <button type="button" className="new-chat-secondary" disabled={busy} onClick={() => void act(async () => { await api.request('chatDecline', { id: row.id }); })}>Decline</button>
        </div>)}</section>}
        {!group && shownOutgoing.length > 0 && <section><h3>Sent requests</h3>{shownOutgoing.map(row => <div className="new-chat-connection" key={row.id}>
          <button type="button" className="new-chat-row" data-chat-result onClick={() => onProfile(row.user)} disabled={busy}><PersonLabel person={row.user} /></button>
          <button type="button" className="new-chat-secondary" disabled={busy} onClick={() => void act(async () => { await api.request('chatRemove', { id: row.id }); })}>Cancel request</button>
        </div>)}</section>}
        {!group && shownBlocks.length > 0 && <section><h3>Blocked people</h3><p>Unblocking does not restore a removed connection.</p>{shownBlocks.map(row => <div className="new-chat-connection" key={row.userId}>
          <span className="new-chat-person">{row.name ?? row.handle ?? 'Person'}</span><button type="button" className="new-chat-secondary" disabled={busy} onClick={() => void act(async () => { await api.request('chatUnblock', { id: row.userId }); })}>Unblock</button>
        </div>)}</section>}
      </div>
    </div>
  </Modal>;
}
