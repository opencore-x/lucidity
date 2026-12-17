import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Download } from 'lucide-react';
import type { AppUpdateState, AppUpdateStatus } from '../src/appUpdates';
import { api } from './api';
import { InlineNotice } from './InlineNotice';
import { SettingRow } from './settingsUi';

type UpdateControls = {
  update?: AppUpdateState;
  check: () => void;
  restart: () => void;
  setWorkbenchTarget: (element: HTMLElement | null) => void;
  setSettingsTarget: (element: HTMLElement | null) => void;
};

const SoftwareUpdatesContext = createContext<UpdateControls | null>(null);

export function useSoftwareUpdates() {
  return useContext(SoftwareUpdatesContext);
}

export function SoftwareUpdates({ children }: { children: ReactNode }) {
  const [update, setUpdate] = useState<AppUpdateState>();
  const [manual, setManual] = useState(false);
  const [dismissedVersion, setDismissedVersion] = useState<string>();
  const [workbenchTarget, setWorkbenchTarget] = useState<HTMLElement | null>(null);
  const [settingsTarget, setSettingsTarget] = useState<HTMLElement | null>(null);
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
        setDismissedVersion(undefined);
        const { state } = event;
        setUpdate(state.status.kind === 'ready' || state.status.kind === 'downloading'
          ? state : { version: state.version, status: { kind: 'checking' } });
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
    if (status?.kind === 'ready') setManual(false);
    if (status?.kind !== 'current' && status?.kind !== 'unavailable') return;
    const timer = window.setTimeout(() => setManual(false), 6000);
    return () => window.clearTimeout(timer);
  }, [manual, status]);

  function fail(kind: 'failed' | 'install-failed') {
    setUpdate(previous => ({ version: previous?.version ?? '', status: { kind } }));
  }

  function check() {
    void api.request('checkAppUpdate', undefined).catch(() => fail('failed'));
  }

  function restart() {
    void api.request('restartForAppUpdate', undefined).catch(() => {
      fail('install-failed');
      setManual(true);
    });
  }

  let notice: ReactNode;
  if (status?.kind === 'ready' && status.version !== dismissedVersion) {
    notice = <InlineNotice className="app-update-ready" icon={Download} title="Update ready" text={`Version ${status.version}`}
      actions={<>
        <button type="button" className="app-update-restart" onClick={restart}>Restart to update</button>
        <button type="button" onClick={() => { setDismissedVersion(status.version); setManual(false); }}>Later</button>
      </>} />;
  } else if (manual && status && status.kind !== 'ready') {
    notice = <InlineNotice className="app-update-status" text={statusText(update) ?? 'Checking for updates…'}
      pending={status.kind === 'checking' || status.kind === 'downloading'}
      onDismiss={() => setManual(false)} dismissLabel="Dismiss update status"
      actions={updateFailed(status.kind) && <button type="button" onClick={check}>Retry</button>} />;
  }

  const target = settingsTarget ?? workbenchTarget;
  return <SoftwareUpdatesContext.Provider value={{ update, check, restart, setWorkbenchTarget, setSettingsTarget }}>
    {children}
    {notice && (target ? createPortal(notice, target) :
      <aside className="notification-stack app-update-stack" aria-label="Software updates">{notice}</aside>)}
  </SoftwareUpdatesContext.Provider>;
}

function updateFailed(kind: AppUpdateStatus['kind'] | undefined) {
  return kind === 'failed' || kind === 'install-failed';
}

function statusText(update: AppUpdateState | undefined) {
  if (!update) return;
  const { status, version } = update;
  switch (status.kind) {
    case 'unavailable': return 'Updates come with the installed app.';
    case 'checking': return 'Checking for updates…';
    case 'current': return version ? `You're up to date (${version}).` : "You're up to date.";
    case 'downloading': return `Downloading version ${status.version} in the background.`;
    case 'ready': return `Version ${status.version} is ready. Restart to install.`;
    case 'failed': return "Couldn't check for or download an update.";
    case 'install-failed': return "Couldn't restart to update.";
    case 'idle': return undefined;
  }
}

export function SoftwareUpdateSetting() {
  const controls = useSoftwareUpdates();
  if (!controls) return null;
  const { update, check, restart } = controls;
  const kind = update?.status.kind;
  const ready = kind === 'ready';
  return <SettingRow label={update?.version ? `Lucidity Build ${update.version}` : 'Lucidity Build'}
    description={<span role="status">{statusText(update)}</span>}>
    <button className={ready ? 'primary-button' : 'quiet-button'} type="button"
      disabled={!kind || kind === 'unavailable' || kind === 'checking' || kind === 'downloading'} onClick={ready ? restart : check}>
      {ready ? 'Restart to update' : updateFailed(kind) ? 'Retry' : 'Check for Updates…'}
    </button>
  </SettingRow>;
}
