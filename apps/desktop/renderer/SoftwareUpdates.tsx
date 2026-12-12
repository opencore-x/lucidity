import { useEffect, useState } from 'react';
import type { AppUpdateState } from '../src/appUpdates';
import { api } from './api';
import { SettingRow } from './settingsUi';
import { Modal } from './ui';

function useAppUpdateState() {
  const [update, setUpdate] = useState<AppUpdateState>();
  useEffect(() => {
    let received = false;
    let listening = true;
    const unsubscribe = api.subscribe(event => {
      if (event.type === 'appUpdate') {
        received = true;
        setUpdate(event.state);
      }
    });
    void api.request('appUpdateState', undefined).then(state => {
      if (listening && !received) setUpdate(state);
    }).catch(() => {
      if (listening && !received) setUpdate({ version: '', status: { kind: 'failed' } });
    });
    return () => { listening = false; unsubscribe(); };
  }, []);

  function act() {
    const restarting = update?.status.kind === 'ready';
    void api.request(restarting ? 'restartForAppUpdate' : 'checkAppUpdate', undefined).catch(() => {
      setUpdate(previous => ({ version: previous?.version ?? '', status: { kind: restarting ? 'install-failed' : 'failed' } }));
    });
  }

  return { update, act };
}

function statusText(update: AppUpdateState | undefined) {
  if (!update) return;
  const { status, version } = update;
  switch (status.kind) {
    case 'unavailable': return 'Updates come with the installed app.';
    case 'checking': return 'Checking for updates…';
    case 'current': return `You're up to date (${version}).`;
    case 'downloading': return `Downloading version ${status.version}…`;
    case 'ready': return `Version ${status.version} is ready. Restart to install.`;
    case 'failed': return "Couldn't check for updates. Try again later.";
    case 'install-failed': return "Couldn't restart to update. Check for updates to try again.";
    case 'idle': return undefined;
  }
}

function UpdateButton({ update, act }: ReturnType<typeof useAppUpdateState>) {
  const kind = update?.status.kind;
  const ready = kind === 'ready';
  return <button className={ready ? 'primary-button' : 'quiet-button'} type="button"
    disabled={!kind || kind === 'unavailable' || kind === 'checking' || kind === 'downloading'} onClick={act}>
    {ready ? 'Restart to Update' : 'Check for Updates…'}
  </button>;
}

export function SoftwareUpdateSetting() {
  const controls = useAppUpdateState();
  return <SettingRow label={controls.update?.version ? `Lucidity Build ${controls.update.version}` : 'Lucidity Build'}
    description={<span role="status">{statusText(controls.update)}</span>}>
    <UpdateButton {...controls} />
  </SettingRow>;
}

export function SoftwareUpdateDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => api.subscribe(event => { if (event.type === 'showAppUpdates') setOpen(true); }), []);
  return open && <UpdateDialog onClose={() => setOpen(false)} />;
}

function UpdateDialog({ onClose }: { onClose: () => void }) {
  const controls = useAppUpdateState();
  return <Modal title="Software Update" onClose={onClose} className="software-update-dialog"
    footer={<><button onClick={onClose}>Close</button>
      {controls.update?.status.kind !== 'current' && <UpdateButton {...controls} />}
    </>}>
    <p role="status">{statusText(controls.update) ?? 'Checking for updates…'}</p>
  </Modal>;
}
