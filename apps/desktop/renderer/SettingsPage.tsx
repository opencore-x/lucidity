import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Palette, Cpu, Mic, Clock, Monitor, UserRound } from 'lucide-react';
import { ProfileSettings } from './AccountProfile';
import { DevicesSettings } from './DevicesSettings';
import { AppearanceSettings } from './AppearanceSettings';
import { ComputerSettings, type ComputerPage } from './ComputerSettings';
import { Modal } from './ui';
import { api } from './api';
import { NotificationHealth } from './NotificationHealth';
import type { NoticeDiagnostics } from '../src/noticeDiagnostics';
import wordmark from '../../../packages/shared/assets/brand/lucidity-wordmark-chalk.svg';
import './settings.css';
import { SoftwareUpdateSetting, useSoftwareUpdates } from './SoftwareUpdates';
import { WindowsTitlebar } from './WindowsTitlebar';

const pages = [
  ['profile', 'Profile', UserRound], ['appearance', 'Appearance', Palette], ['devices', 'Devices', Monitor], ['accounts', 'AI accounts', UserRound], ['models', 'Default models', Cpu],
  ['voice', 'Voice', Mic], ['schedule', 'Schedule', Clock], ['computer', 'Computer', Monitor], ['health', 'Notification health', Monitor],
] as const;
type Page = typeof pages[number][0];

export function SettingsPage({ onClose, initialPage = 'appearance', diagnostics }: { onClose: () => void; initialPage?: Page; diagnostics: NoticeDiagnostics }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const setUpdateTarget = useSoftwareUpdates()?.setSettingsTarget;
  const scrollRef = useRef<HTMLDivElement>(null), headingRef = useRef<HTMLHeadingElement>(null);
  const [page, setPage] = useState<Page>(initialPage);
  const [computerPage, setComputerPage] = useState<ComputerPage>(initialPage === 'accounts' ? 'accounts' : 'models');
  const [visitedProfile, setVisitedProfile] = useState(initialPage === 'profile');
  const [profileBusy, setProfileBusy] = useState(false);
  const [visitedComputer, setVisitedComputer] = useState(initialPage === 'accounts');
  const [pending, setPending] = useState({ dirty: false, busy: false });
  const [confirmClose, setConfirmClose] = useState(false);
  const onPendingChange = useCallback((dirty: boolean, busy: boolean) => setPending({ dirty, busy }), []);
  const close = () => { if (!pending.busy && !profileBusy) { if (pending.dirty) setConfirmClose(true); else onClose(); } };
  const select = (next: Page) => {
    if (profileBusy) return;
    setPage(next);
    if (next === 'profile') setVisitedProfile(true);
    if (next !== 'profile' && next !== 'appearance' && next !== 'devices' && next !== 'health') { setComputerPage(next); setVisitedComputer(true); }
  };
  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  const previousPage = useRef(page);
  useEffect(() => {
    if (previousPage.current !== page) { scrollRef.current?.scrollTo(0, 0); scrollRef.current?.querySelector<HTMLElement>('#settings-heading')?.focus(); }
    previousPage.current = page;
  }, [page]);
  return <dialog ref={dialogRef} aria-label="Settings" data-settings-page={page} className={`settings-page ${api.platform === 'darwin' ? 'mac' : ''}`}
    onKeyDown={event => {
      if (event.key === 'Escape' && event.target instanceof Element && event.target.closest('dialog') === event.currentTarget) {
        event.preventDefault(); event.stopPropagation(); close();
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); }
    }}
    onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); close(); } }}>
    <WindowsTitlebar />
    <aside className="settings-sidebar">
      <header aria-hidden="true" />
      <h1>Settings</h1>
      <nav aria-label="Settings categories">
        <p className="settings-group-label">Personal</p>
        {pages.map(([id, label, Icon]) => <div key={id}>
          {id === 'accounts' && <p className="settings-group-label">Lucid</p>}
          <button disabled={profileBusy} aria-current={page === id ? 'page' : undefined} onClick={() => select(id)}><Icon size={17} />{label}</button>
        </div>)}
      </nav>
      <img className="settings-sidebar-footer" src={wordmark} width={203} height={82} alt="Lucidity" />
    </aside>
    <main className="settings-main">
      <header className="settings-titlebar"><button autoFocus className="settings-back" disabled={pending.busy || profileBusy} onClick={close}><ArrowLeft size={16} />Back</button></header>
      <div className="settings-scroll" ref={scrollRef}><section className={`settings-content ${page === 'health' ? 'settings-health' : ''}`} aria-labelledby="settings-heading">
        {page !== 'devices' && page !== 'accounts' && <>
          <h2 id="settings-heading" tabIndex={-1} ref={headingRef}>{pages.find(([id]) => id === page)?.[1]}</h2>
          {page !== 'models' && <p className="settings-intro">{page === 'profile' ? 'How people find you across Lucidity. Shared with your phone.' : page === 'health' ? 'Review notification reliability on this desktop.' : page === 'appearance' ? 'Choose how Lucidity looks. Saved on this desktop.' : page === 'computer' ? 'Manage this app and settings for your paired computer.' : 'Shared with your iPhone and saved on your paired computer.'}</p>}
        </>}
        {visitedProfile && <div hidden={page !== 'profile'}><ProfileSettings onBusy={setProfileBusy} /></div>}
        <div hidden={page !== 'appearance'}><AppearanceSettings /></div>
        {page === 'devices' && <DevicesSettings headingRef={headingRef} />}
        {page === 'computer' && <SoftwareUpdateSetting />}
        {page === 'health' && <NotificationHealth diagnostics={diagnostics} />}
        {visitedComputer && <div hidden={page === 'profile' || page === 'appearance' || page === 'devices' || page === 'health'}><ComputerSettings active={computerPage === page} page={computerPage} onPendingChange={onPendingChange} /></div>}
      </section></div>
    </main>
    <aside ref={setUpdateTarget} className="notification-stack app-update-stack" aria-label="Software updates" />
    {confirmClose && <Modal title="Discard unsaved computer settings?" className="settings-confirm" onClose={() => setConfirmClose(false)}>
      <div className="settings-confirm-body"><p>Your Appearance choices are saved. The unsaved changes to your computer settings will be discarded.</p></div>
      <footer><button onClick={() => setConfirmClose(false)}>Keep editing</button><button className="primary-button" onClick={onClose}>Discard changes</button></footer>
    </Modal>}
  </dialog>;
}
