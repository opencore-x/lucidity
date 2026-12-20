import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleAlert, Download, Info, LoaderCircle, RotateCw, X } from 'lucide-react';
import type { AppUpdateState, AppUpdateStatus } from '../src/appUpdates';
import { api } from './api';
import { BrandMark } from './BrandMark';
import './softwareUpdates.css';

type UpdateControls = {
  update?: AppUpdateState;
  check: () => void;
  download: (version: string) => void;
  restart: () => void;
  setWorkbenchTarget: (element: HTMLElement | null) => void;
  setSettingsTarget: (element: HTMLElement | null) => void;
  setRow: (element: HTMLElement | null) => void;
};

const SoftwareUpdatesContext = createContext<UpdateControls | null>(null);

export function useSoftwareUpdates() {
  return useContext(SoftwareUpdatesContext);
}

export function SoftwareUpdates({ children }: { children: ReactNode }) {
  const [update, setUpdate] = useState<AppUpdateState>();
  const [manual, setManual] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  const [workbenchTarget, setWorkbenchTarget] = useState<HTMLElement | null>(null);
  const [settingsTarget, setSettingsTarget] = useState<HTMLElement | null>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let received = false;
    let listening = true;
    const unsubscribe = api.subscribe(event => {
      if (event.type === 'appUpdate') {
        received = true;
        setUpdate(event.state);
        if (event.state.status.kind === 'install-failed') setManual(true);
      }
      if (event.type === 'appUpdateCheckRequested') {
        received = true;
        setManual(true);
        setDismissed(undefined);
        const { state } = event;
        setUpdate('version' in state.status ? state : { version: state.version, status: { kind: 'checking' } });
      }
    });
    void api.request('appUpdateState', undefined).then(state => {
      if (listening && !received) setUpdate(state);
    }).catch(() => {
      if (listening && !received) setUpdate({ version: '', status: { kind: 'failed' } });
    });
    return () => { listening = false; unsubscribe(); };
  }, []);

  const status = update?.status;
  useEffect(() => {
    if (!manual) return;
    if (status?.kind === 'ready' || status?.kind === 'available') setManual(false);
    if (status?.kind !== 'current' && status?.kind !== 'unavailable') return;
    const timer = window.setTimeout(() => setManual(false), 6000);
    return () => window.clearTimeout(timer);
  }, [manual, status]);

  function fail() {
    setUpdate(previous => ({ version: previous?.version ?? '', status: { kind: 'failed' } }));
    setManual(true);
  }

  function check() {
    setManual(true);
    setDismissed(undefined);
    void api.request('checkAppUpdate', undefined).catch(fail);
  }

  function download(version: string) {
    setDismissed(undefined);
    void api.request('downloadAppUpdate', version).catch(fail);
  }

  function restart() {
    setDismissed(undefined);
    void api.request('restartForAppUpdate', undefined).catch(() => {
      setUpdate(previous => previous && previous.status.kind === 'ready'
        ? { ...previous, status: { kind: 'install-failed', version: previous.status.version } } : previous);
      setManual(true);
    });
  }

  // Hiding a transfer must not suppress the later restart decision.
  const key = status && 'version' in status ? status.kind + ':' + status.version : undefined;
  const visible = key ? key !== dismissed : manual;
  const controls = { update, check, download, restart, setWorkbenchTarget, setSettingsTarget, setRow };
  const notice = visible && update && !row && <UpdateNotice update={update} controls={controls}
    dismiss={() => { setDismissed(key); setManual(false); }} />;
  const target = settingsTarget ?? workbenchTarget;
  return <SoftwareUpdatesContext.Provider value={controls}>
    {children}
    {notice && (target ? createPortal(notice, target) :
      <aside className="notification-stack app-update-stack" aria-label="Software updates">{notice}</aside>)}
  </SoftwareUpdatesContext.Provider>;
}

function bytes(size: number) {
  return size < 1_000_000 ? Math.ceil(size / 1000) + ' KB' : Math.round(size / 1_000_000) + ' MB';
}

function describe({ status, version }: AppUpdateState, controls: UpdateControls) {
  const retry = { label: 'Retry', Icon: CircleAlert };
  switch (status.kind) {
    case 'idle': return { text: 'Checks for updates without downloading them.', label: 'Check for Updates', run: controls.check };
    case 'unavailable': return { text: 'Updates come with the installed app.', label: 'Check for Updates', Icon: Info };
    case 'checking': return { text: 'Checking for updates…', Icon: LoaderCircle };
    case 'current': return { text: version ? `You’re up to date (${version}).` : 'You’re up to date.', Icon: Check,
      label: 'Check for Updates', run: controls.check };
    case 'available': return { text: `Version ${status.version}${status.size ? '  ·  ' + bytes(status.size) : ''}`,
      label: 'Download', run: () => controls.download(status.version), Icon: Download };
    case 'downloading': return { text: `Downloading ${status.version}…`, Icon: status.total ? Download : LoaderCircle };
    case 'ready': return { text: `Version ${status.version} installs when you quit Lucidity Build.`,
      label: 'Restart to update', run: controls.restart, Icon: RotateCw };
    case 'failed': return { ...retry, text: 'Couldn’t check for updates.', run: controls.check };
    case 'download-failed': return { ...retry, text: `Couldn’t download ${status.version}.`, run: () => controls.download(status.version) };
    case 'install-failed': return { ...retry, text: 'Couldn’t restart to update.', run: controls.restart };
  }
}

function Progress({ status }: { status: Extract<AppUpdateStatus, { kind: 'downloading' }> }) {
  if (!status.total || status.transferred === undefined) return null;
  return <div className="update-progress">
    <progress aria-label="Update download" max={status.total} value={status.transferred} />
    <span>{Math.floor(100 * status.transferred / status.total)}%</span>
  </div>;
}

function UpdateNotice({ update, controls, dismiss }: { update: AppUpdateState; controls: UpdateControls; dismiss: () => void }) {
  const { status } = update;
  const { text, label, run, Icon } = describe(update, controls);
  if (status.kind === 'available' || status.kind === 'ready') {
    return <section className={`update-card app-update-${status.kind}`} key={status.kind}>
      <div className="update-brand"><BrandMark size={15} />Lucidity Build</div>
      <div role="status">
        <strong>{status.kind === 'ready' ? 'Ready to install' : 'Update available'}</strong>
        <div>{text}</div>
      </div>
      <div className="update-actions">
        <button type="button" onClick={run}>{Icon && <Icon size={15} aria-hidden />}{label}</button>
        <button type="button" onClick={dismiss}>Later</button>
      </div>
    </section>;
  }
  const downloading = status.kind === 'downloading';
  return <section className="app-update-status">
    <div className="update-summary">
      {Icon && <Icon size={16} aria-hidden />}
      <span role="status">{text}</span>
      {!downloading && <button type="button" aria-label="Dismiss update status" onClick={dismiss}><X size={15} /></button>}
    </div>
    {downloading && <>
      <Progress status={status} />
      <div className="update-transfer">
        {status.total && status.transferred !== undefined ? `${bytes(status.transferred)} of ${bytes(status.total)}` : 'Downloading in the background'}
        <button type="button" onClick={dismiss}>Hide</button>
      </div>
    </>}
    {label === 'Retry' && <button type="button" className="quiet-button" onClick={run}>Retry</button>}
  </section>;
}

export function SoftwareUpdateSetting() {
  const controls = useSoftwareUpdates();
  if (!controls) return null;
  const { update } = controls;
  const { text, label, run, Icon } = describe(update ?? { version: '', status: { kind: 'unavailable' } }, controls);
  const status = update?.status;
  const primary = status?.kind === 'available' || status?.kind === 'ready';
  return <div className="setting-row update-setting" ref={controls.setRow}>
    <div className="update-app-icon"><BrandMark size={28} /></div>
    <div className="setting-copy">
      <strong>Lucidity Build</strong> {update?.version}
      <div role="status">{!primary && Icon && <Icon size={15} aria-hidden />}{status?.kind === 'current' ? 'You’re up to date.' : text}</div>
    </div>
    {status?.kind === 'downloading' && <Progress status={status} />}
    {label && <button className={primary ? 'primary-button' : 'quiet-button'} type="button" disabled={!run} onClick={run}>
      {primary && Icon && <Icon size={15} aria-hidden />}{label}
    </button>}
  </div>;
}
