import { useState } from 'react';
import { Code2, EllipsisVertical, ListTodo, MessageCircle, Settings2 } from 'lucide-react';
import { AccountProfileProvider, ChatIdentityGate } from './AccountProfile';
import { App } from './App';
import { Chat } from './Chat';
import { Tasks } from './Tasks';
import { Popover } from './Popover';
import type { ConnectionView } from '../src/protocol';
import './desktopShell.css';

type Mode = 'code' | 'tasks' | 'chat';
const modes = [['code', 'Code', Code2], ['tasks', 'Tasks', ListTodo], ['chat', 'Chat', MessageCircle]] as const;
export function DesktopShell({ accountId, computerId, connection }: { accountId: string; computerId: string; connection: ConnectionView }) {
  const [mode, setMode] = useState<Mode>(() => {
    try { const saved = localStorage.getItem(`desktop-mode:${accountId}`); return saved === 'tasks' || saved === 'chat' ? saved : 'code'; } catch { return 'code'; }
  });
  const [unread, setUnread] = useState(0);
  const [projectRequest, setProjectRequest] = useState<{ id: string; sequence: number }>();
  const [taskRequest, setTaskRequest] = useState<{ id: string; sequence: number }>();
  const [visited, setVisited] = useState<Set<Mode>>(() => new Set([mode]));
  const select = (next: Mode) => {
    setMode(next); setVisited(current => new Set([...current, next]));
    try { localStorage.setItem(`desktop-mode:${accountId}`, next); } catch { /* current mode still works */ }
  };
  const openTask = (id: string) => { setTaskRequest(current => ({ id, sequence: (current?.sequence ?? 0) + 1 })); select('tasks'); };
  return <AccountProfileProvider accountId={accountId}><App accountId={accountId} computerId={computerId} connection={connection} active={mode === 'code'} onActivateCode={() => select('code')} onOpenTask={openTask}
    modeSwitcher={(openSettings) => <div className="mode-navigation">
      <nav className="mode-switcher" aria-label="Workspace mode">{modes.map(([key, label, Icon]) =>
        <button key={key} aria-pressed={mode === key} onClick={() => select(key)}><Icon size={key === 'chat' ? 14 : 15} /><span>{label}</span>{key === 'chat' && unread > 0 && <span className="chat-mode-unread" aria-label={`${unread} unread messages`}>{unread > 99 ? '99+' : unread}</span>}</button>)}</nav>
      <Popover label="More options" className="mode-more" trigger={<EllipsisVertical size={17} />}>
        {close => <><button className="mode-menu-item" onClick={() => { close(); openSettings(); }}><Settings2 size={15} /><span>Settings</span></button></>}
      </Popover>
    </div>}
    personalContent={<>
      <section className="personal-mode" hidden={mode !== 'chat'} aria-label="Chat workspace"><ChatIdentityGate active={mode === 'chat'}><Chat key={accountId} accountId={accountId} active={mode === 'chat'} onCode={() => select('code')} onUnread={setUnread} onOpenProject={id => { setProjectRequest(current => ({ id, sequence: (current?.sequence ?? 0) + 1 })); select('tasks'); }} /></ChatIdentityGate></section>
      {visited.has('tasks') && <section className="personal-mode" hidden={mode !== 'tasks'} aria-label="Tasks workspace"><Tasks projectRequest={projectRequest} taskRequest={taskRequest} accountId={accountId} active={mode === 'tasks'} /></section>}
    </>}
  /></AccountProfileProvider>;
}
