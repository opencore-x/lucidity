import { useState } from 'react';
import { Code2, EllipsisVertical, ListTodo, Settings2, StickyNote } from 'lucide-react';
import { App } from './App';
import { Tasks } from './Tasks';
import { Notes } from './Notes';
import { Popover } from './Popover';
import './desktopShell.css';

type Mode = 'code' | 'tasks' | 'notes';
const modes = [['code', 'Code', Code2], ['tasks', 'Tasks', ListTodo], ['notes', 'Notes', StickyNote]] as const;
export function DesktopShell({ accountId }: { accountId: string }) {
  const [mode, setMode] = useState<Mode>(() => {
    try { const saved = localStorage.getItem(`desktop-mode:${accountId}`); return saved === 'tasks' || saved === 'notes' ? saved : 'code'; } catch { return 'code'; }
  });
  const [visited, setVisited] = useState<Set<Mode>>(() => new Set([mode]));
  const select = (next: Mode) => {
    setMode(next); setVisited(current => new Set([...current, next]));
    try { localStorage.setItem(`desktop-mode:${accountId}`, next); } catch { /* current mode still works */ }
  };
  return <App active={mode === 'code'} onActivateCode={() => select('code')}
    modeSwitcher={openSettings => <div className="mode-navigation">
      <nav className="mode-switcher" aria-label="Workspace mode">{modes.map(([key, label, Icon]) =>
        <button key={key} aria-pressed={mode === key} onClick={() => select(key)}><Icon size={15} /><span>{label}</span></button>)}</nav>
      <Popover label="More options" className="mode-more" trigger={<EllipsisVertical size={17} />}>
        {close => <button className="mode-menu-item" onClick={() => { close(); openSettings(); }}><Settings2 size={15} /><span>Settings</span></button>}
      </Popover>
    </div>}
    personalContent={<>
      {visited.has('tasks') && <section className="personal-mode" hidden={mode !== 'tasks'} aria-label="Tasks workspace"><Tasks accountId={accountId} active={mode === 'tasks'} /></section>}
      {visited.has('notes') && <section className="personal-mode" hidden={mode !== 'notes'} aria-label="Notes workspace"><Notes accountId={accountId} active={mode === 'notes'} /></section>}
    </>}
  />;
}
