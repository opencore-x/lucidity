import { useState } from 'react';
import type { Changes, Workspace } from '../src/protocol';
import { api, errorText } from './api';
import { Modal } from './ui';
export function DeliveryModal({
  workspace,
  changes,
  hasDrafts,
  onClose,
}: {
  workspace: Workspace;
  changes?: Changes;
  hasDrafts: boolean;
  onClose: () => void;
}) {
  const [operation, setOperation] = useState<'commit' | 'push' | 'pr'>(
    'commit',
  );
  const [selected, setSelected] = useState(
    new Set(changes?.files.map((f) => f.path)),
  );
  const [message, setMessage] = useState('');
  const [title, setTitle] = useState(workspace.name);
  const [body, setBody] = useState('');
  const [base, setBase] = useState(workspace.baseBranch);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [url, setUrl] = useState('');
  async function submit() {
    setBusy(true);
    setError('');
    setResult('');
    try {
      if (operation === 'commit') {
        const r = await api.request('commit', {
          workspaceId: workspace.id,
          message,
          files: [...selected],
        });
        setResult(
          `Committed ${r.head.slice(0, 8)}. Ready to push when you are.`,
        );
      }
      if (operation === 'push') {
        const r = await api.request('push', { workspaceId: workspace.id });
        setResult(`Pushed ${r.branch} to origin.`);
      }
      if (operation === 'pr') {
        const r = await api.request('pullRequest', {
          workspaceId: workspace.id,
          title,
          body,
          base,
        });
        setUrl(r.url);
        setResult(
          r.state === 'OPEN'
            ? 'Pull request open. You can continue this conversation with follow-ups.'
            : `Pull request state: ${r.state.toLowerCase()}.`,
        );
      }
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Finish this change"
      onClose={onClose}
      className="delivery-modal"
    >
      <div className="delivery-tabs">
        {(['commit', 'push', 'pr'] as const).map((kind) => (
          <button
            key={kind}
            className={operation === kind ? 'active' : ''}
            disabled={busy}
            onClick={() => {
              setOperation(kind);
              setError('');
              setResult('');
            }}
          >
            {kind === 'pr'
              ? 'Pull request'
              : kind === 'push'
                ? 'Push'
                : 'Commit'}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {operation === 'commit' && (
          <>
            <p>
              Commit selected files on{' '}
              <strong>{changes?.branch || workspace.branch}</strong>.
            </p>
            {hasDrafts && (
              <p className="form-error">
                Save your edited files before committing.
              </p>
            )}
            <div className="commit-files">
              {changes?.files.map((file) => (
                <label key={file.path}>
                  <input
                    type="checkbox"
                    checked={selected.has(file.path)}
                    onChange={() =>
                      setSelected((current) => {
                        const next = new Set(current);
                        next.has(file.path)
                          ? next.delete(file.path)
                          : next.add(file.path);
                        return next;
                      })
                    }
                  />
                  <span>{file.path}</span>
                  <small>{file.status}</small>
                </label>
              ))}
            </div>
            <label>
              Commit message
              <input
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Describe the change"
              />
            </label>
          </>
        )}
        {operation === 'push' && (
          <p>
            Push <strong>{changes?.branch || workspace.branch}</strong> to{' '}
            <strong>origin</strong>. This publishes the branch’s commits using
            your existing Git authentication.
          </p>
        )}
        {operation === 'pr' && (
          <>
            <p>
              Push your branch first, then open a draft pull request. Uses your
              existing GitHub CLI login.
            </p>
            <label>
              Title
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              Base branch
              <input
                required
                value={base}
                onChange={(e) => setBase(e.target.value)}
              />
            </label>
            <label>
              Description
              <textarea
                rows={5}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="What changed and how was it tested?"
              />
            </label>
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {result && (
          <p className="form-success" role="status">
            {result}
          </p>
        )}
        {url && (
          <button
            type="button"
            className="text-button"
            onClick={() =>
              void api
                .request('openExternal', { url })
                .catch((cause) => setError(errorText(cause)))
            }
          >
            Open pull request ↗
          </button>
        )}
        <footer>
          <button className="quiet-button" type="button" onClick={onClose}>
            Close
          </button>
          <button
            className="primary-button"
            disabled={
              busy ||
              (operation === 'commit' &&
                (hasDrafts || !selected.size || !!result))
            }
          >
            {busy
              ? 'Working…'
              : operation === 'commit'
                ? 'Commit selected'
                : operation === 'push'
                  ? 'Push branch'
                  : 'Create draft PR'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
