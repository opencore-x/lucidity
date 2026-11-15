import { useRef, useState } from 'react';
import { api, errorText } from './api';
import { Modal } from './ui';
export interface FileAction {
  kind: 'create' | 'createFolder' | 'rename' | 'delete';
  path: string;
  version?: string;
}
export function FileActionModal({
  workspaceId,
  action,
  onClose,
  onDone,
}: {
  workspaceId: string;
  action: FileAction;
  onClose: () => void;
  onDone: (result: { path: string; recoveryId?: string }) => void;
}) {
  const [name, setName] = useState(action.kind === 'rename' ? action.path : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const title =
    action.kind === 'createFolder' ? 'New folder' : action.kind === 'create'
      ? 'New file'
      : action.kind === 'rename'
        ? 'Rename file'
        : 'Delete file';
  async function submit() {
    setBusy(true);
    setError('');
    try {
      if (action.kind === 'delete')
        onDone({
          path: action.path,
          ...(await api.request('deleteFile', {
            workspaceId,
            path: action.path,
            version: action.version!,
          })),
        });
      else if (action.kind === 'rename')
        onDone(
          await api.request('renameFile', {
            workspaceId,
            path: action.path,
            next: name.trim(),
          }),
        );
      else if (action.kind === 'createFolder')
        onDone(await api.request('createFolder', { workspaceId, path: name.trim() }));
      else
        onDone(
          await api.request('createFile', { workspaceId, path: name.trim() }),
        );
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  }
  return (
    <Modal title={title} onClose={onClose} initialFocus={input}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {action.kind === 'delete' ? (
          <p>
            Delete <strong>{action.path}</strong>? You can
            undo the deletion after it completes.
          </p>
        ) : (
          <label>
            {action.kind === 'createFolder' ? 'Folder path' : 'File path'}
            <input
              ref={input}
              required
              value={name}
              placeholder={action.kind === 'createFolder' ? 'src/new-folder' : 'src/new-file.ts'}
              maxLength={4096}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="quiet-button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary-button" disabled={busy}>
            {busy ? 'Working…' : title}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
