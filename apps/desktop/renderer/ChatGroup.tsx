import { useEffect, useRef, useState } from 'react';
import { UsersRound } from 'lucide-react';
import { GROUP_CHAT_LIMIT, type GroupConversationSummary } from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import type { ChatRequests } from '../src/chatService';
import { api, errorText } from './api';
import { PersonAvatar } from './PersonButton';
import { Modal } from './ui';

export function GroupAvatar() {
  return <span className="person-avatar chat-group-avatar" aria-hidden="true"><UsersRound size={17} /></span>;
}

export function ChatGroup({ group, onClose, onOpen, onChange, onLeave }: {
  group?: GroupConversationSummary;
  onClose: () => void;
  onOpen: (id: string) => Promise<void>;
  onChange: () => Promise<void>;
  onLeave: () => void;
}) {
  const [panel, setPanel] = useState<'members' | 'pick' | 'leave'>(group ? 'members' : 'pick');
  const [contacts, setContacts] = useState<ChatRequests['chatConnections']['output']>();
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [creationId] = useState(uuidv7);
  const lock = useRef(false);

  useEffect(() => {
    if (panel !== 'pick') return;
    let stale = false;
    void api.request('chatConnections', { kind: 'accepted' })
      .then(rows => { if (!stale) setContacts(rows); }, cause => { if (!stale) setError(errorText(cause)); });
    return () => { stale = true; };
  }, [panel, retry]);

  const max = GROUP_CHAT_LIMIT - (group?.members.length ?? 1);
  const eligible = contacts?.filter(contact => !group?.members.some(member => member.id === contact.user.id));
  async function submit() {
    if (lock.current || (panel === 'pick' && selected.length < (group ? 1 : 2))) return;
    lock.current = true; setBusy(true); setError('');
    try {
      if (panel === 'leave' && group) {
        await api.request('chatLeaveGroup', { id: group.id });
        onLeave();
      } else if (group) {
        await api.request('chatAddMembers', { id: group.id, memberIds: selected });
        await onChange(); setSelected([]); setPanel('members');
      } else {
        const result = await api.request('chatCreateGroup', { id: creationId, title: title.trim(), memberIds: selected });
        await onOpen(result.id);
      }
    } catch (cause) { setError(errorText(cause)); }
    finally { lock.current = false; setBusy(false); }
  }

  return <Modal title={panel === 'leave' ? 'Leave group?' : panel === 'members' ? 'Group members' : group ? 'Add people' : 'New group chat'}
    onClose={() => { if (!busy) onClose(); }} className="chat-dialog chat-group-dialog">
    {error && <p className="chat-error" role="alert">{error}</p>}
    {panel === 'members' && group && <>
      <p className="chat-group-name">{group.title} <small>{group.members.length} people</small></p>
      <ul className="chat-member-list">{group.members.map(person => <li className="chat-contact" key={person.id}>
        <PersonAvatar person={person} /><span>{person.name}{person.handle && <small>@{person.handle}</small>}</span>
      </li>)}</ul>
      <footer className="chat-group-actions">
        <button disabled={!group.canMessage || max < 1} onClick={() => { setError(''); setPanel('pick'); }}>Add people</button>
        <button onClick={() => { setError(''); setPanel('leave'); }}>Leave group</button>
      </footer>
    </>}
    {panel === 'leave' && <>
      <p>You’ll stop receiving messages from {group?.title}.</p>
      <footer className="chat-group-actions"><button disabled={busy} onClick={() => setPanel('members')}>Cancel</button>
        <button className="chat-group-danger" disabled={busy} onClick={() => void submit()}>Leave group</button></footer>
    </>}
    {panel === 'pick' && <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      {!group && <label className="chat-group-title">Group name <small>Optional</small>
        <input value={title} maxLength={120} onChange={event => setTitle(event.target.value)} placeholder="Use the members’ names" disabled={busy} /></label>}
      <p className="chat-muted">{group ? 'New members only see messages sent after they join.' : 'Choose at least two connections.'}</p>
      {!contacts && !error && <p role="status">Loading contacts…</p>}
      {!contacts && error && <button type="button" onClick={() => { setError(''); setRetry(n => n + 1); }}>Retry contacts</button>}
      {eligible?.length === 0 && <p className="chat-muted">No connections to add.</p>}
      <div className="chat-member-list">{eligible?.map(({ user }) => <label key={user.id} className="chat-contact chat-group-option">
        <PersonAvatar person={user} /><span>{user.name}{user.handle && <small>@{user.handle}</small>}</span>
        <input type="checkbox" checked={selected.includes(user.id)}
          disabled={busy || (!selected.includes(user.id) && selected.length >= max)}
          onChange={event => setSelected(current => event.target.checked ? [...current, user.id] : current.filter(id => id !== user.id))} />
      </label>)}</div>
      <footer className="chat-group-actions">
        <button type="button" disabled={busy} onClick={() => group ? setPanel('members') : onClose()}>Cancel</button>
        <button className="chat-group-primary" disabled={busy || selected.length < (group ? 1 : 2)}>
          {busy ? 'Saving…' : group ? 'Add selected' : 'Start group'}
        </button>
      </footer>
    </form>}
  </Modal>;
}
