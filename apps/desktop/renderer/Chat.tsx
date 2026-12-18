import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, ArrowDown, ArrowUp, Plus, RefreshCw, Reply, Search, X } from 'lucide-react';
import type { HumanConversationSummary, MessageWithAuthor, ParticipantIdentity } from '@lucidity/shared';
import { chatReceiptLabel, MESSAGE_MAX_LENGTH } from '@lucidity/shared';
import { ChatStateStore, type ChatState } from '../src/chatState';
import { api, errorText } from './api';
import { PersonAvatar, PersonButton } from './PersonButton';
import { Modal, IconButton } from './ui';
import { useDesktopCommands } from './useDesktopCommands';
import { ChatProfile, ChatReport } from './ChatPeople';
import { NewChat } from './NewChat';
import { ChatGroup, GroupAvatar } from './ChatGroup';
import { ChatLucidStatus, ChatTask } from './ChatMessageDetails';
import { ComposerFrame } from './ComposerFrame';
import { ConversationFind, useConversationFind } from './ConversationFind';
import { useChatComposerTip } from './useChatComposerTip';
import './chat.css';

export const chatTime = (value: Date | string) => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const listTime = (value: Date | string) => new Date(value).toDateString() === new Date().toDateString() ? chatTime(value)
  : new Date(value).toLocaleDateString([], { month: 'short', day: 'numeric' });

export function Chat({ accountId, active, onCode, onUnread, onOpenProject }: { onOpenProject: (id: string) => void; accountId: string; active: boolean; onCode: () => void; onUnread: (count: number) => void }) {
  const [store] = useState(() => new ChatStateStore(accountId, api, localStorage));
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [selected, setSelected] = useState(''), [query, setQuery] = useState('');
  const [groupSheet, setGroupSheet] = useState(false);
  const [contacts, setContacts] = useState(false), [person, setPerson] = useState<ParticipantIdentity>();
  const contactsOpener = useRef<HTMLElement | null>(null);
  const showNewChat = (event: React.MouseEvent<HTMLButtonElement>) => { contactsOpener.current = event.currentTarget; setContacts(true); };
  const search = useRef<HTMLInputElement>(null), detailOpener = useRef<HTMLElement | null>(null);
  const profileOpener = useRef<HTMLElement | null>(null);
  const [task, setTask] = useState<MessageWithAuthor>(), [focusRequest, requestFocus] = useState<'task' | 'profile' | 'search' | null>(null);
  const closeTask = () => { setTask(undefined); requestFocus('task'); };
  const closeProfile = () => { setPerson(undefined); requestFocus('profile'); };
  const openProfile = (value: ParticipantIdentity) => {
    profileOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTask(undefined); setPerson(value);
  };
  useEffect(() => {
    if (!focusRequest) return;
    const opener = focusRequest === 'profile' ? profileOpener.current : detailOpener.current;
    const target = focusRequest !== 'search' && opener?.isConnected ? opener : search.current;
    target?.focus({ preventScroll: true }); requestFocus(null);
  }, [focusRequest]);
  useEffect(() => { store.start(); return () => store.dispose(); }, [store]);
  useEffect(() => { onUnread(state.conversations?.reduce((total, row) => total + row.unreadCount, 0) ?? 0); }, [state.conversations, onUnread]);
  useDesktopCommands(command => {
    if (!active) return false;
    if (command === 'find' && !selected) { search.current?.focus(); search.current?.select(); return true; }
    if (command === 'search' || command === 'quickOpen') { setPerson(undefined); setTask(undefined); setSelected(''); requestFocus('search'); return true; }
    if (command === 'closeTab') { if (person) closeProfile(); else if (task) closeTask(); else { setSelected(''); requestFocus('search'); } return true; }
    return false;
  });
  const conversation = state.conversations?.find(row => row.id === selected);
  const selectedGroup = conversation?.kind === 'group' ? conversation : undefined;
  useEffect(() => { if (groupSheet && !selectedGroup) setGroupSheet(false); }, [groupSheet, selectedGroup]);
  const tip = useChatComposerTip(active && !!conversation && !state.drafts[selected]?.text && !contacts && !person && !task &&
    !!state.threads[selected]?.safety?.canMessage && !state.threads[selected]?.error);
  const select = (row: HumanConversationSummary) => { setPerson(undefined); setTask(undefined); setSelected(row.id); void store.load(row.id); };
  const opened = async (id: string) => { await store.refresh(); setTask(undefined); setSelected(id); void store.load(id); setContacts(false); setGroupSheet(false); setPerson(undefined); };
  const rows = state.conversations?.filter(row => (row.kind === 'group'
    ? [row.title, ...row.members.map(member => member.name)].join(' ')
    : `${row.otherUser.name} ${row.otherUser.handle ?? ''}`).toLowerCase().includes(query.toLowerCase()));
  return <div className={`chat-workspace ${conversation ? 'has-thread' : ''} ${task || person ? 'has-detail' : ''}`}>
    <aside className="chat-sidebar" aria-label="Conversations">
      <div className="file-filter chat-search"><Search size={14} aria-hidden="true" /><input ref={search} aria-label="Search conversations" placeholder="Search conversations" value={query} onChange={event => setQuery(event.target.value)} />
        <IconButton label="Clear conversation search" disabled={!query} onClick={() => { setQuery(''); search.current?.focus(); }}><X size={14} /></IconButton>
        <IconButton label="Refresh conversations" onClick={() => void store.refresh()}><RefreshCw size={14} /></IconButton>
        <IconButton label="New chat" onClick={showNewChat}><Plus size={15} /></IconButton></div>
      {state.error && <div className="chat-error" role="alert">{state.error}<button onClick={() => void store.refresh()}>Try again</button></div>}
      {!state.conversations && !state.error && <p className="social-empty" role="status">Loading conversations…</p>}
      {rows?.length === 0 && <div className="social-empty"><p>{query ? 'No matching conversations.' : 'Your conversations start here.'}</p>{!query && <button onClick={showNewChat}>Find a colleague</button>}</div>}
      <div className="chat-conversations">{rows?.map(row => <button key={row.id} className={`chat-conversation ${row.id === selected ? 'selected' : ''}`} onClick={() => select(row)} aria-current={row.id === selected ? 'true' : undefined}>
        {row.kind === 'group' ? <GroupAvatar /> : <PersonAvatar person={row.otherUser} />}<span className="chat-conversation-copy"><span className="chat-conversation-heading"><strong>{row.kind === 'group' ? row.title : row.otherUser.name}</strong><time>{row.lastMessage ? listTime(row.lastMessage.createdAt) : ''}</time></span>
          <span className="chat-preview-row"><span className="chat-preview">{row.lastMessage?.senderKind === 'agent' ? 'AI · ' : row.lastMessage?.senderUserId === state.me?.id ? 'You: ' : row.kind === 'group' && row.lastMessage ? `${row.members.find(member => member.id === row.lastMessage?.senderUserId)?.name ?? 'Former member'}: ` : ''}{row.lastMessage?.content ?? 'Say hello'}</span>
            {row.unreadCount > 0 && <span className="chat-unread" aria-label={`${row.unreadCount} unread messages`}>{row.unreadCount > 99 ? '99+' : row.unreadCount}</span>}</span></span>
      </button>)}</div>
      <footer><button onClick={showNewChat}>Contacts & requests</button></footer>
    </aside>
    {conversation ? <ChatThread key={`${conversation.id}:${selectedGroup?.joinedVersion ?? 0}`} onMembers={() => setGroupSheet(true)} conversation={conversation} state={state} store={store} active={active} detailOpen={!!task || !!person} tip={tip} onCode={onCode} onBack={() => { setTask(undefined); setSelected(''); }} onTask={(message, opener) => { setPerson(undefined); detailOpener.current = opener; setTask({ ...message }); }} onProfile={openProfile} />
      : <main className="chat-welcome"><button onClick={showNewChat}><Plus size={15} aria-hidden="true" />New chat</button></main>}
    {task && <ChatTask key={task.id} accountId={accountId} message={task} onClose={closeTask} />}
    {contacts && <NewChat opener={contactsOpener} onClose={() => setContacts(false)} onOpen={opened}
      onProfile={value => { setContacts(false); openProfile(value); profileOpener.current = contactsOpener.current; }} />}
    {groupSheet && selectedGroup && <ChatGroup group={selectedGroup} onClose={() => setGroupSheet(false)}
      onChange={async () => { await store.refresh(); if (selected) void store.load(selected); }}
      onLeave={() => { store.forgetGroup(selected); setSelected(''); setGroupSheet(false); requestFocus('search'); void store.refresh(); }} />}
    {person && <ChatProfile onOpenProject={onOpenProject} key={person.id} person={person} onClose={closeProfile} onOpen={opened} onChanged={() => { void store.refresh(); if (selected) void store.load(selected); }} />}
  </div>;
}

function ChatThread({ conversation, state, store, active, detailOpen, tip, onCode, onBack, onProfile, onTask, onMembers }: {
  conversation: HumanConversationSummary; onMembers: () => void; state: ChatState; store: ChatStateStore; active: boolean; detailOpen: boolean; tip: string; onCode: () => void; onBack: () => void; onProfile: (person: ParticipantIdentity) => void; onTask: (message: MessageWithAuthor, opener: HTMLButtonElement) => void;
}) {
  const id = conversation.id, thread = state.threads[id], draft = state.drafts[id] ?? { text: '' };
  const group = conversation.kind === 'group' ? conversation : undefined;
  const joinedVersion = group?.joinedVersion;
  const other = conversation.kind !== 'group' ? conversation.otherUser : undefined;
  const name = group?.title ?? other?.name ?? 'Chat';
  const scroll = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const findHold = useRef(false);
  const resumeAfterFind = useRef(false);
  const pinned = useRef(true), previousHeight = useRef<{ height: number; top: number } | undefined>(undefined);
  const [atBottom, setAtBottom] = useState(true), [reference, setReference] = useState<MessageWithAuthor>(), [referenceError, setReferenceError] = useState('');
  const [report, setReport] = useState<MessageWithAuthor>();
  const [now, setNow] = useState(Date.now());
  const messages = thread?.messages ?? [], outgoing = state.outgoing.filter(row => row.conversationId === id);
  const find = useConversationFind(active && !detailOpen ? id : undefined);
  useDesktopCommands(command => command === 'find' && find.show());
  const loadEarlier = () => {
    if (!thread?.more || thread.loading || !messages.length) return;
    if (scroll.current) previousHeight.current = { height: scroll.current.scrollHeight, top: scroll.current.scrollTop };
    pinned.current = false;
    setAtBottom(false);
    void store.load(id, messages[0].id);
  };
  const jumpToLatest = () => {
    findHold.current = false;
    resumeAfterFind.current = false;
    pinned.current = true;
    scroll.current?.scrollTo({ top: scroll.current.scrollHeight });
  };
  const holdFindMatch = (hold: boolean, restore = false) => {
    if (hold === findHold.current) return;
    findHold.current = hold;
    if (hold) {
      resumeAfterFind.current = pinned.current;
      pinned.current = false;
    } else if (restore && resumeAfterFind.current) jumpToLatest();
  };
  useLayoutEffect(() => {
    if (!input.current || !active) return;
    input.current.style.height = 'auto';
    input.current.style.height = `${input.current.scrollHeight}px`;
  }, [draft.text, active]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element || !active || !element.clientHeight) return;
    if (previousHeight.current !== undefined && !thread?.loading) { element.scrollTop = previousHeight.current.top + element.scrollHeight - previousHeight.current.height; previousHeight.current = undefined; }
    else if (pinned.current) element.scrollTop = element.scrollHeight;
  }, [messages, outgoing.length, active, thread?.loading, draft.text, detailOpen]);
  const privateReplyChanged = useCallback(() => {
    const element = scroll.current;
    if (active && element?.clientHeight && pinned.current && previousHeight.current === undefined) element.scrollTop = element.scrollHeight;
  }, [active]);
  useEffect(() => {
    const root = scroll.current;
    const me = state.me?.id;
    if (!root || !active || detailOpen || !me || !thread?.safety?.canMessage || thread.error) return;
    const mark = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus() || document.querySelector('dialog[open]')) return;
      const bounds = root.getBoundingClientRect();
      if (!bounds.height || !bounds.width) return;
      const ids: string[] = [];
      for (const row of root.querySelectorAll<HTMLElement>('[data-incoming-id]')) {
        const rect = row.getBoundingClientRect();
        const overlap = Math.min(bounds.bottom, rect.bottom) - Math.max(bounds.top, rect.top);
        if (rect.height && overlap >= Math.min(rect.height, bounds.height) / 2) ids.push(row.dataset.incomingId!);
      }
      if (ids.length) void store.read(id, ids);
    };
    window.addEventListener('focus', mark);
    document.addEventListener('visibilitychange', mark);
    const timer = setInterval(mark, 800);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', mark);
      document.removeEventListener('visibilitychange', mark);
    };
  }, [active, detailOpen, id, store, state.me?.id, thread?.error, thread?.safety?.canMessage]);
  const openReference = async (messageId: string) => {
    setReferenceError('');
    try { setReference(await store.reference(id, messageId, joinedVersion)); } catch (cause) { setReferenceError(errorText(cause)); }
  };
  const send = () => { void store.send(id, joinedVersion); input.current?.focus(); };
  const reply = (message: MessageWithAuthor) => { store.draft(id, { ...draft, reply: message }, joinedVersion); input.current?.focus(); };
  return <main className="chat-thread" aria-label={`Chat with ${name}`}>
    <header className="chat-thread-header"><IconButton label="Back to conversations" onClick={onBack}><ArrowLeft size={18} /></IconButton>
      {group ? <button className="chat-person-heading" onClick={onMembers}><GroupAvatar /><span><strong>{name}</strong><small>{group.members.length} people</small></span></button>
        : other && <button className="chat-person-heading" onClick={() => onProfile(other)}><PersonAvatar person={other} /><span><strong>{name}</strong><small>{other.handle ? `@${other.handle}` : 'Profile'}</small></span></button>}
      {group ? <button className="chat-profile-link" onClick={onMembers}>Members</button>
        : other && <button className="chat-profile-link" onClick={() => onProfile(other)}>Profile</button>}</header>
    <div ref={scroll} className="chat-history" onScroll={() => { const element = scroll.current!; if (!element.clientHeight) return; const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 36; pinned.current = nearBottom && !findHold.current; setAtBottom(nearBottom); }}>
      <div ref={history} className="chat-history-inner">
        {thread?.more && messages.length > 0 && <button className="chat-history-more" disabled={thread.loading} onClick={loadEarlier}>Load earlier messages</button>}
        {!thread?.loaded && !thread?.error && <p className="social-empty" role="status">Loading messages…</p>}
        {thread?.loaded && !messages.length && thread.safety?.canMessage && <div className="social-empty"><p>This is the start of your conversation with {name}.</p></div>}
        {messages.map((message, index) => <div key={message.id}>
          {(!index || new Date(message.createdAt).toDateString() !== new Date(messages[index - 1].createdAt).toDateString()) && <div className="chat-day">{new Date(message.createdAt).toLocaleDateString([], { weekday: 'short', month: 'long', day: 'numeric' })}</div>}
          <article className={`chat-message ${message.senderUserId === state.me?.id && message.senderKind === 'human' ? 'mine' : ''}`} data-message-id={message.id} data-incoming-id={message.senderUserId !== state.me?.id ? message.id : undefined}>
            <div className="chat-message-meta">{message.senderKind === 'agent' ? <strong>{message.lucidInvocation ? 'Lucid' : `${message.authorName} · via AI`}</strong> : <PersonButton onProfile={onProfile} person={{ id: message.senderUserId, name: message.authorName, handle: message.authorHandle, avatarUrl: message.authorAvatarUrl }} />}
              <time title={new Date(message.createdAt).toLocaleString()}>{chatTime(message.createdAt)}</time>
              {message.senderKind === 'agent' && message.lucidInvocation && <small>Requested by {message.authorName}</small>}</div>
            <div className="chat-bubble">{message.replyToId && <button className="chat-quote" onClick={() => void openReference(message.replyToId!)}><Reply size={13} /><span>{messages.find(row => row.id === message.replyToId)?.content.slice(0, 140) ?? 'View replied message'}</span></button>}
              <p>{message.content}</p>{message.taskId && <button className="chat-task-link" onClick={event => onTask(message, event.currentTarget)}>{message.commentId ? 'Open comment' : 'Open task'}</button>}</div>
            <div className="chat-message-actions"><button onClick={() => reply(message)} aria-label={`Reply to ${message.authorName}`}><Reply size={13} /> Reply</button>
              {message.senderUserId !== state.me?.id && <button onClick={() => setReport(message)}>Report</button>}
              {message.senderUserId === state.me?.id && message.senderKind === 'human' && <small>{chatReceiptLabel(thread?.receipts.filter(row => row.messageId === message.id) ?? [], !!group)}</small>}</div>
          </article>
          {!group && message.lucidInvocation && <ChatLucidStatus key={`${store.accountId}:${message.lucidInvocation.id}`} accountId={store.accountId} active={active} recipient={name} onCode={onCode} message={message} myId={state.me?.id} onLayout={privateReplyChanged} onRefresh={() => void store.load(id)} />}
        </div>)}
        {outgoing.map(row => <article key={row.id} className="chat-message mine chat-outgoing" data-outgoing-id={row.id}><div className="chat-bubble"><p>{row.content}</p></div>
          {!row.sending && row.error && <div role="alert" className="chat-send-status">{row.error}<button onClick={() => void store.retry(row.id)}>Retry send</button></div>}</article>)}
        <div className="chat-end" />
      </div>
    </div>
    {find.open && <ConversationFind input={find.input} viewport={scroll} content={history}
      onClose={find.close} onFindMatch={holdFindMatch} earlier={!!thread?.more && messages.length > 0} loading={!!thread?.loading} onLoad={loadEarlier} />}
    <div className="chat-compose-wrap">
      {!atBottom && <button className="chat-jump" onClick={jumpToLatest}><ArrowDown size={14} /> Latest messages</button>}
      {thread?.error && <div className="chat-error" role="alert">{thread.error}<button onClick={() => void store.load(id)}>Retry messages</button></div>}
      {referenceError && <div className="chat-error" role="alert">{referenceError}<button onClick={() => setReferenceError('')}>Dismiss</button></div>}
      {thread?.safety && !thread.safety.canMessage && <div className="chat-error">{thread.safety.blockedByMe ? 'You blocked this person. Unblock them in Profile to reconnect.' : 'Messaging is unavailable for this conversation.'}{other && <button onClick={() => onProfile(other)}>Profile</button>}</div>}
      {state.storageError && <p role="alert">{state.storageError}</p>}
      <ComposerFrame surfaceClassName="chat-composer" footnote={<><span className="chat-typing" role="status">{(thread?.typingUntil ?? 0) > now ? `${name} is typing…` : ''}</span><span className="chat-composer-tip">{(thread?.typingUntil ?? 0) > now ? '' : tip}</span></>}>
        {draft.reply && <div className="chat-reply-draft"><Reply size={14} /><span>Replying to {draft.reply.authorName}<small>{draft.reply.content}</small></span><IconButton label="Cancel reply" onClick={() => store.draft(id, { text: draft.text }, joinedVersion)}><X size={14} /></IconButton></div>}
        <textarea ref={input} className="composer-text-input" rows={1} aria-label={`Message ${name}`} placeholder={`Message ${name}…`} maxLength={MESSAGE_MAX_LENGTH} value={draft.text}
          onChange={event => { store.draft(id, { ...draft, text: event.target.value }, joinedVersion); if (!group && thread?.safety?.canMessage) store.typing(id); }}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }} />
        <div className="composer-actions chat-composer-toolbar"><button className="send-button" title="Send message · Enter" aria-label="Send message" disabled={!draft.text.trim() || !thread?.safety?.canMessage || !!thread.error} onClick={send}><ArrowUp size={17} /></button></div>
      </ComposerFrame>
    </div>
    {reference && <Modal title="Referenced message" onClose={() => setReference(undefined)} className="chat-dialog"><p className="chat-muted">{reference.authorName} · {new Date(reference.createdAt).toLocaleString()}</p><p className="chat-reference-text">{reference.content}</p><button onClick={() => { reply(reference); setReference(undefined); }}>Reply to this message</button></Modal>}
    {report && <ChatReport message={report} onClose={() => setReport(undefined)} />}
  </main>;
}
