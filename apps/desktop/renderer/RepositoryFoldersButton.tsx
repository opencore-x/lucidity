import { useEffect, useRef, useState } from 'react';
import { FolderPlus } from 'lucide-react';
import { api, errorText } from './api';
import { useDesktopConnection } from './useDesktopConnection';
import './repositoryFolders.css';

export function RepositoryFoldersButton({ onAdded }: { onAdded?: () => void }) {
  const connection = useDesktopConnection();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const local = !!connection?.localComputerId && connection.localComputerId === connection.presence?.computer?.id;
  const ready = local && connection?.connected && connection.workReady !== false && connection.presence?.daemonConnected && connection.presence.readOnly === false;
  const add = async () => {
    setBusy(true); setMessage('');
    try {
      const folders = await api.request('addRepositoryFolders', undefined);
      if (alive.current && folders) {
        setMessage(folders.length ? `${folders.length} ${folders.length === 1 ? 'repository found' : 'repositories found'} and available in Lucidity.` : 'No Git repositories found in the selected folders.');
        if (folders.length) onAdded?.();
      }
    } catch (error) { if (alive.current) setMessage(errorText(error)); }
    finally { if (alive.current) setBusy(false); }
  };
  return <div className="repository-folder-add">
    <button className="quiet-button" disabled={!ready || busy} onClick={() => void add()}><FolderPlus size={16} />Add folder</button>
    <p>{!connection ? 'Checking computer…' : !local ? 'To add folders, open Lucidity on the computer that holds your repositories.'
      : !ready ? 'Connect to this computer and use control here to add folders.' : 'Choose a repository or a parent folder. Lucidity finds Git repositories inside it while you continue.'}</p>
    {busy && <p role="status">Looking for Git repositories…</p>}
    {message && <p role="status">{message}</p>}
  </div>;
}
