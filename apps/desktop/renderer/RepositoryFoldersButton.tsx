import { useEffect, useRef, useState } from 'react';
import { Folder, FolderPlus } from 'lucide-react';
import type { RepositoryFolderScan } from '../src/protocol';
import { api, errorText } from './api';
import { useDesktopConnection } from './useDesktopConnection';
import './repositoryFolders.css';

export function RepositoryFoldersButton({ onAdded }: { onAdded?: () => void }) {
  const connection = useDesktopConnection();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [latest, setLatest] = useState<RepositoryFolderScan | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const accountId = connection?.account?.id, computerId = connection?.presence?.computer?.id;
  const local = !!connection?.localComputerId && connection.localComputerId === computerId;
  const ready = local && connection?.connected && connection.workReady !== false && connection.presence?.daemonConnected && connection.presence.readOnly === false;
  const scan = latest && latest.accountId === accountId && latest.computerId === computerId ? latest : null;
  useEffect(() => {
    if (!accountId || !computerId) return;
    let active = true, received = false;
    const unsubscribe = api.subscribe(event => {
      if (event.type === 'repositoryFolderScan' && event.scan.accountId === accountId && event.scan.computerId === computerId) {
        received = true;
        setLatest(event.scan);
      }
    });
    void api.request('repositoryFolderScan', undefined).then(value => {
      if (active && !received) setLatest(value);
    }, () => {});
    return () => { active = false; unsubscribe(); };
  }, [accountId, computerId]);
  const add = async () => {
    setBusy(true); setError('');
    try {
      const folders = await api.request('addRepositoryFolders', undefined);
      if (alive.current && folders?.length) onAdded?.();
    } catch (cause) { if (alive.current) setError(errorText(cause)); }
    finally { if (alive.current) setBusy(false); }
  };
  const scanMessage = scan?.status === 'scanning' ? 'Looking for Git repositories…'
    : scan?.status === 'failed' ? scan.message
    : scan?.status === 'complete' && scan.count ? `${scan.count} ${scan.count === 1 ? 'repository' : 'repositories'} available in Lucidity.`
    : 'No Git repositories found.';
  return <div className="repository-folder-add">
    <button className="quiet-button" disabled={!ready || busy || scan?.status === 'scanning'} onClick={() => void add()}><FolderPlus size={16} />Add folder</button>
    <p>{!connection ? 'Checking computer…' : !local ? 'To add folders, open Lucidity on the computer that holds your repositories.'
      : !ready ? 'Connect to this computer and use control here to add folders.' : 'Choose a repository or a parent folder. Lucidity finds Git repositories inside it while you continue.'}</p>
    {scan && <div className="repository-folder-selection">
      <ul aria-label="Selected folders">{scan.folders.map(folder => <li key={folder.path} title={folder.path}><Folder size={16} aria-hidden="true" /><span>{folder.name}</span></li>)}</ul>
      <p role={scan.status === 'failed' ? 'alert' : 'status'}>{scanMessage}</p>
    </div>}
    {error && (scan?.status !== 'failed' || scan.message !== error) && <p role="alert">{error}</p>}
  </div>;
}
