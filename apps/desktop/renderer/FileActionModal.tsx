import { useState } from 'react';
import { api, errorText } from './api';
import { Modal } from './ui';
export interface FileAction {
  kind: 'create' | 'rename' | 'delete';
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
  const title =
    action.kind === 'create'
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
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {action.kind === 'delete' ? (
          <p>
            Delete <strong>{action.path}</strong> from this workspace? You can
            undo the deletion after it completes.
          </p>
        ) : (
          <label>
            Path in workspace
            <input
              autoFocus
              required
              value={name}
              placeholder="src/new-file.ts"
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
