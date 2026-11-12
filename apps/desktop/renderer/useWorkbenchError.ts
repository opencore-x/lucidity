import { useCallback, useRef, useState } from 'react';
import type { ConnectionView, Snapshot } from '../src/protocol';

// Older relays return only a message, so recognize their exact ownership error
// as well as the desktop's preflight rejection. Do not classify other failures.
const controlErrors = new Set([
  'This device is observing. Choose Use here before controlling AI work.',
  'Choose “Use on this device” before making changes.',
]);

export function useWorkbenchError() {
  const [notice, setNotice] = useState<{ message: string; needsControl: boolean; workspaceId?: string }>({ message: '', needsControl: false });
  const controlling = useRef(false);
  const workspaces = useRef<Set<string> | undefined>(undefined);
  const setError = useCallback((message: string, workspaceId?: string) => {
    if (workspaceId && workspaces.current && !workspaces.current.has(workspaceId)) return;
    const needsControl = controlErrors.has(message);
    setNotice({
      workspaceId,
      // A late rejection must still report that the action failed, but must not
      // describe an old connection's ownership as the desktop's current state.
      message: needsControl && controlling.current
        ? 'The request was blocked before reaching your computer. Please try again.' : message,
      needsControl: needsControl && !controlling.current,
    });
  }, []);
  const updateConnection = useCallback((view: ConnectionView) => {
    const next = view.auth === 'signed-in' && view.connected && view.presence?.readOnly === false;
    const regainedControl = next && !controlling.current;
    controlling.current = next;
    if (regainedControl) setNotice(current => current.needsControl ? { message: '', needsControl: false } : current);
  }, []);
  const updateSnapshot = useCallback((snapshot: Snapshot) => {
    workspaces.current = new Set(snapshot.workspaces.map(workspace => workspace.id));
    setNotice(current => current.workspaceId && !workspaces.current!.has(current.workspaceId)
      ? { message: '', needsControl: false } : current);
  }, []);
  return [notice.message, setError, updateConnection, updateSnapshot] as const;
}
