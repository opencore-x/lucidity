import { useEffect, useRef } from 'react';
import { ArrowLeft, Palette } from 'lucide-react';
import { AppearanceSettings } from './AppearanceSettings';
import { api } from './api';
import './settings.css';

export function SettingsPage({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return <dialog ref={dialogRef} aria-label="Settings" className={`settings-page ${api.platform === 'darwin' ? 'mac' : ''}`}
    onKeyDown={event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); }
    }}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <aside className="settings-sidebar">
      <header><button className="settings-back" onClick={onClose}><ArrowLeft size={16} />Back</button></header>
      <h1>Settings</h1>
      <nav aria-label="Settings categories">
        <p className="settings-group-label">Personal</p>
        <button aria-current="page"><Palette size={17} />Appearance</button>
      </nav>
      <p className="settings-sidebar-footer">Lucidity</p>
    </aside>
    <main className="settings-main">
      <div className="settings-titlebar" />
      <div className="settings-scroll"><section className="settings-content" aria-labelledby="settings-heading">
        <h2 id="settings-heading">Appearance</h2>
        <p className="settings-intro">Choose how Lucidity looks. Saved on this desktop.</p>
        <AppearanceSettings />
      </section></div>
    </main>
  </dialog>;
}
