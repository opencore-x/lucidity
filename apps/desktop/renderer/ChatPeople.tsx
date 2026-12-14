import { useAccountProfile } from './AccountProfile';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, EllipsisVertical, X } from 'lucide-react';
import { Popover } from './Popover';
import { ChatContextDetails, projectAccess, type ProfileContext } from './ChatContextDetails';
import { uuidv7 } from 'uuidv7';
import { MESSAGE_REPORT_REASONS, type MessageWithAuthor, type ParticipantIdentity, type PublicProfile } from '@lucidity/shared';
import type { ChatRequests } from '../src/chatService';
import { api, errorText } from './api';
import { Modal } from './ui';
import { PersonAvatar } from './PersonButton';
import './chatPeople.css';

type Connections = ChatRequests['chatConnections']['output'];
export function ChatContacts({ onClose, onOpen, onProfile, onGroup }: { onGroup: () => void; onClose: () => void; onOpen: (id: string) => Promise<void>; onProfile: (person: ParticipantIdentity) => void }) {
  const [accepted, setAccepted] = useState<Connections>(), [pending, setPending] = useState<Connections>([]), [outgoing, setOutgoing] = useState<Connections>([]);
  const [blocks, setBlocks] = useState<ChatRequests['chatBlocks']['output']>([]);
  const [handle, setHandle] = useState(''), [error, setError] = useState(''), [actionError, setActionError] = useState(''), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  const search = useRef<HTMLInputElement>(null), mounted = useRef(true), mutation = useRef(false);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    let current = true; setError('');
    void Promise.all([api.request('chatConnections', { kind: 'accepted' }), api.request('chatConnections', { kind: 'pending' }), api.request('chatConnections', { kind: 'outgoing' }), api.request('chatBlocks', undefined)])
      .then(([a, p, o, b]) => { if (current) { setAccepted(a); setPending(p); setOutgoing(o); setBlocks(b); } }).catch(cause => { if (current) setError(errorText(cause)); });
    return () => { current = false; };
  }, [revision]);
  const act = async (action: () => Promise<unknown>) => {
    if (mutation.current) return; mutation.current = true; setBusy(true); setActionError('');
    try { await action(); if (mounted.current) setRevision(value => value + 1); }
    catch (cause) { if (mounted.current) setActionError(errorText(cause)); }
    finally { mutation.current = false; if (mounted.current) setBusy(false); }
  };
  return <Modal title="New chat" onClose={onClose} initialFocus={search} className="chat-dialog">
    <button type="button" onClick={onGroup}>New group chat</button>
    <form className="chat-find" onSubmit={event => { event.preventDefault(); void act(async () => { const person = await api.request('chatProfile', { handle }); if (mounted.current) onProfile(person); }); }}>
      <label htmlFor="chat-find-handle">Find someone by @handle</label><div><input id="chat-find-handle" ref={search} value={handle} onChange={event => setHandle(event.target.value)} placeholder="@handle" autoComplete="off" /><button disabled={busy || !handle.trim()}>Find</button></div>
    </form>
    {error && <div className="chat-error" role="alert">{error}<button onClick={() => setRevision(value => value + 1)}>Try again</button></div>}
    {actionError && <p className="chat-error" role="alert">{actionError}</p>}
    {!accepted && !error && <p role="status">Loading contacts…</p>}
    {pending.length > 0 && <section><h3>Connection requests</h3>{pending.map(row => <div className="chat-contact" key={row.id}><button className="chat-contact-person" onClick={() => onProfile(row.user)}><PersonAvatar person={row.user} /><span>{row.user.name}<small>@{row.user.handle}</small></span></button>
      <button disabled={busy} onClick={() => void act(() => api.request('chatAccept', { id: row.id }))}>Accept</button><button disabled={busy} onClick={() => void act(() => api.request('chatDecline', { id: row.id }))}>Decline</button></div>)}</section>}
    {accepted && <section><h3>Contacts</h3>{!accepted.length && <p className="chat-muted">No connections yet. Find a colleague by their handle to connect.</p>}
      {accepted.map(row => <div className="chat-contact" key={row.id}><button className="chat-contact-person" onClick={() => onProfile(row.user)}><PersonAvatar person={row.user} /><span>{row.user.name}<small>@{row.user.handle}</small></span></button>
        <button disabled={busy} onClick={() => void act(async () => { const thread = await api.request('chatOpen', { handle: row.user.handle }); if (mounted.current) await onOpen(thread.id); })}>Message</button></div>)}</section>}
    {!!outgoing.length && <section><h3>Sent requests</h3>{outgoing.map(row => <div className="chat-contact" key={row.id}><button className="chat-contact-person" onClick={() => onProfile(row.user)}><PersonAvatar person={row.user} /><span>{row.user.name}<small>Request pending</small></span></button><button disabled={busy} onClick={() => void act(() => api.request('chatRemove', { id: row.id }))}>Cancel request</button></div>)}</section>}
    {!!blocks.length && <section><h3>Blocked people</h3><p className="chat-muted">Unblocking does not restore a removed connection.</p>{blocks.map(row => <div className="chat-contact" key={row.userId}><span>{row.name ?? row.handle ?? 'Person'}</span><button disabled={busy} onClick={() => void act(() => api.request('chatUnblock', { id: row.userId }))}>Unblock</button></div>)}</section>}
  </Modal>;
}

export function ChatProfile({ person, onClose, onOpen, onChanged, onOpenProject }: { onOpenProject: (id: string) => void; person: ParticipantIdentity; onClose: () => void; onOpen: (id: string) => Promise<void>; onChanged: () => void }) {
  const accountProfile = useAccountProfile();
  const ownProfile = accountProfile?.me?.id === person.id ? accountProfile.me : undefined;
  const lookupHandle = ownProfile?.handle ?? person.handle;
  const [profile, setProfile] = useState<PublicProfile>(), [connections, setConnections] = useState<Connections>([]);
  const [projects, setProjects] = useState<ChatRequests['chatProjects']['output']>([]), [organizations, setOrganizations] = useState<ChatRequests['chatOrganizations']['output']>([]);
  const [safety, setSafety] = useState<ChatRequests['chatSafety']['output']>(), [me, setMe] = useState('');
  const [error, setError] = useState(''), [actionError, setActionError] = useState(''), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  const [confirm, setConfirm] = useState<'block' | 'remove'>(), [report, setReport] = useState(false);
  const mounted = useRef(true), mutation = useRef(false);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    let current = true; setError(''); setLoading(true);
    void Promise.all([lookupHandle ? api.request('chatProfile', { id: person.id, handle: lookupHandle }) : Promise.resolve(undefined),
      api.request('chatConnections', { kind: 'accepted' }), api.request('chatConnections', { kind: 'pending' }), api.request('chatConnections', { kind: 'outgoing' }),
      lookupHandle ? api.request('chatProjects', { handle: lookupHandle }) : Promise.resolve([]), lookupHandle ? api.request('chatOrganizations', { handle: lookupHandle }) : Promise.resolve([]),
      api.request('chatSafety', { id: person.id }), api.request('chatMe', undefined)])
      .then(([p, a, i, o, shared, orgs, safe, self]) => { if (current) { setProfile(p); setConnections([...a, ...i, ...o]); setProjects(shared); setOrganizations(orgs); setSafety(safe); setMe(self.id); } })
      .catch(cause => { if (current) setError(errorText(cause)); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [person.id, lookupHandle, revision]);
  const act = async (action: () => Promise<unknown>) => {
    if (mutation.current) return; mutation.current = true; setBusy(true); setActionError('');
    try { await action(); if (mounted.current) { setConfirm(undefined); setRevision(value => value + 1); onChanged(); } }
    catch (cause) { if (mounted.current) setActionError(errorText(cause)); }
    finally { mutation.current = false; if (mounted.current) setBusy(false); }
  };
  const confirmation = useRef<HTMLDivElement>(null);
  useEffect(() => { confirmation.current?.focus(); }, [confirm]);
  const [stack, setStack] = useState<{ context: ProfileContext; opener: HTMLElement | null }[]>([]);
  const [restore, setRestore] = useState<HTMLElement | null>(null);
  const entry = stack.at(-1)?.context;
  const closeButton = useRef<HTMLButtonElement>(null), backButton = useRef<HTMLButtonElement>(null);
  const push = (context: ProfileContext) => setStack(items => [...items, { context, opener: document.activeElement instanceof HTMLElement ? document.activeElement : null }]);
  const back = () => { setRestore(stack.at(-1)?.opener ?? null); setStack(items => items.slice(0, -1)); };
  useEffect(() => {
    if (restore?.isConnected) restore.focus({ preventScroll: true });
    else if (entry) backButton.current?.focus();
    setRestore(null);
  }, [entry]);
  useEffect(() => { closeButton.current?.focus(); }, []);
  const shown = profile ?? ownProfile ?? person, connection = connections.find(row => row.user.id === person.id), self = !!ownProfile || me === person.id;
  return <aside className="chat-profile-panel" aria-label="Profile" onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !(event.target as Element).closest('dialog')) { event.stopPropagation(); if (entry) back(); else onClose(); }
  }}>
    <header className="chat-context-header">
      {entry ? <button ref={backButton} aria-label={stack.length > 1 ? 'Back to organization' : 'Back to profile'} onClick={back}><ArrowLeft size={15} /><span>Back</span></button> : <span>Profile</span>}
      {entry && <span>{entry.kind === 'project' ? 'Project' : 'Organization'}</span>}
      <div className="chat-context-header-actions">
        {!entry && !loading && !error && !self && <Popover label="Profile actions" trigger={<EllipsisVertical size={16} />}>
          {close => <>{connection?.status === 'accepted' && <button disabled={busy} onClick={() => { close(); setConfirm('remove'); }}>Remove connection</button>}
            {!safety?.blockedByMe && <button disabled={busy} onClick={() => { close(); setConfirm('block'); }}>Block</button>}<button disabled={busy} onClick={() => { close(); setReport(true); }}>Report profile</button></>}
        </Popover>}
        <button ref={closeButton} aria-label="Close profile" title="Close profile" onClick={onClose}><X size={16} /></button>
      </div>
    </header>
    <div className="chat-context-content" hidden={!!entry}>
    <div className="chat-profile-heading"><PersonAvatar person={shown} large /><div><h2>{shown.name}</h2>{shown.handle && <p>@{shown.handle}</p>}</div></div>
    {!loading && !error && <p className="chat-connection-state">{self ? 'Your profile' : safety?.blockedByMe ? 'Blocked' : connection?.status === 'accepted' ? 'Connected' : connection?.status === 'pending' ? 'Connection pending' : 'Not connected'}</p>}
    {self && accountProfile && <button className="chat-profile-edit" onClick={() => { onClose(); accountProfile.edit(); }}>Edit your handle</button>}
    {profile?.bio && <p className="chat-bio">{profile.bio}</p>}
    {!lookupHandle && <p>No public handle yet. This is the identity saved with the conversation.</p>}
    {loading && <p role="status">Loading profile…</p>}
    {error && <div className="chat-error" role="alert">{error}<button onClick={() => setRevision(value => value + 1)}>Try again</button></div>}
    {actionError && <p className="chat-error" role="alert">{actionError}</p>}
    {!loading && !error && !self && <div className="chat-profile-actions">
      {safety?.blockedByMe ? <><p>You blocked this person. Messages and connection requests are stopped. Unblocking does not restore your connection.</p><button disabled={busy} onClick={() => void act(() => api.request('chatUnblock', { id: person.id }))}>Unblock</button></>
        : <>{connection?.status === 'accepted' && person.handle && <button disabled={busy || !safety?.canMessage} onClick={() => void act(async () => { const thread = await api.request('chatOpen', { handle: person.handle! }); if (mounted.current) await onOpen(thread.id); })}>Message</button>}
          {connection?.status === 'pending' && (connection.direction === 'incoming' ? <><button disabled={busy} onClick={() => void act(() => api.request('chatAccept', { id: connection.id }))}>Accept connection</button><button disabled={busy} onClick={() => void act(() => api.request('chatDecline', { id: connection.id }))}>Decline</button></>
            : <button disabled={busy} onClick={() => void act(() => api.request('chatRemove', { id: connection.id }))}>Cancel pending request</button>)}
          {!connection && person.handle && <button disabled={busy} onClick={() => void act(() => api.request('chatConnect', { handle: person.handle! }))}>Connect</button>}
          {connection?.status === 'accepted' && !safety?.canMessage && <p>Messaging is unavailable for this person.</p>}
        </>}
    </div>}
    {!loading && !error && <>
      <section><h3>Shared projects</h3>{projects.length ? projects.map(project => <button className="chat-context-row" data-project={project.id} key={project.id} onClick={event => { event.currentTarget.focus(); push({ kind: 'project', value: project }); }}>
        <span className="project-color" style={{ background: project.color ?? 'var(--muted)' }} /><span className="chat-context-row-copy"><strong>{project.name}</strong><small>{projectAccess(project.access)}</small></span><ChevronRight size={14} />
      </button>) : <p className="chat-muted">No shared projects.</p>}</section>
      <section><h3>Organizations in common</h3>{organizations.length ? organizations.map(org => <button className="chat-context-row" data-organization={org.id} key={org.id} onClick={event => { event.currentTarget.focus(); push({ kind: 'organization', value: org }); }}>
        <PersonAvatar person={org} /><span className="chat-context-row-copy"><strong>{org.name}</strong><small>@{org.handle}</small></span><ChevronRight size={14} />
      </button>) : <p className="chat-muted">No shared organizations.</p>}</section>
    </>}
    {confirm && <div ref={confirmation} tabIndex={-1} className="chat-confirm" role="group" aria-label={confirm === 'block' ? 'Confirm block' : 'Confirm removal'}><p>{confirm === 'block' ? 'Block this person? This removes your connection and stops messages and connection requests. Unblocking will not restore the connection.' : 'Remove this connection? Existing messages remain. You must reconnect before sending more messages. Use Block to also stop new connection requests.'}</p>
      <button disabled={busy} onClick={() => void act(() => confirm === 'block' ? api.request('chatBlock', { id: person.id }) : api.request('chatRemove', { id: connection!.id }))}>{confirm === 'block' ? 'Confirm block' : 'Remove connection now'}</button><button disabled={busy} onClick={() => setConfirm(undefined)}>Cancel</button></div>}
    </div>
    {entry && <div className="chat-context-content" key={`${entry.kind}:${entry.value.id}`}><ChatContextDetails context={entry} person={shown} sharedProjects={projects} onProject={value => push({ kind: 'project', value })} onOpenProject={onOpenProject} /></div>}
    {report && <ChatReport person={person} onClose={() => setReport(false)} />}
  </aside>;
}

export function ChatReport({ message, person, onClose }: { message?: MessageWithAuthor; person?: ParticipantIdentity; onClose: () => void }) {
  const [id] = useState(uuidv7), [reason, setReason] = useState<(typeof MESSAGE_REPORT_REASONS)[number]>('harassment');
  const [details, setDetails] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [sent, setSent] = useState(false);
  const lock = useRef(false);
  return <Modal title={message ? 'Report message' : 'Report profile'} onClose={onClose} className="chat-dialog">
    {sent ? <><p role="status">Report submitted for review.</p><button onClick={onClose}>Done</button></> : <form className="chat-report" onSubmit={event => {
      event.preventDefault(); if (lock.current) return; lock.current = true; setBusy(true); setError('');
      const result = message ? api.request('chatReport', { id, messageId: message.id, reason, details }) : api.request('chatReportProfile', { id, contentType: 'profile', contentId: person!.id, reason, details });
      void result.then(() => setSent(true)).catch(cause => setError(errorText(cause))).finally(() => { lock.current = false; setBusy(false); });
    }}><p>The reported content and your explanation will be sent to moderators. Reporting does not block this person.</p>
      <label>Reason<select value={reason} onChange={event => setReason(event.target.value as typeof reason)}>{MESSAGE_REPORT_REASONS.map(value => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></label>
      <label>Details (optional)<textarea value={details} maxLength={2000} onChange={event => setDetails(event.target.value)} /></label>
      {error && <p role="alert">{error}</p>}<button disabled={busy}>{busy ? 'Submitting…' : 'Submit report'}</button></form>}
  </Modal>;
}
