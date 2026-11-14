import { useCallback, useRef, useState } from 'react';
import type { ConnectionView, Snapshot } from '../src/protocol';

// Older relays return only a message, so recognize their exact ownership error
// as well as the desktop's preflight rejection. Do not classify other failures.
const controlErrors = new Set([
  'This device is observing. Choose Use here before controlling AI work.',
  'Choose “Use on this device” before making changes.',
]);

export function useWorkbenchError() {
  const [notices, setNotices] = useState<{ id: number; message: string; needsControl: boolean; workspaceId?: string }[]>([]);
  const nextId = useRef(0);
  const controlling = useRef(false);
  const workspaces = useRef<Set<string> | undefined>(undefined);
  const setError = useCallback((message: string, workspaceId?: string) => {
    if (!message) { setNotices([]); return; }
    if (workspaceId && workspaces.current && !workspaces.current.has(workspaceId)) return;
    const needsControl = controlErrors.has(message);
    const notice = {
      id: ++nextId.current,
      workspaceId,
      // A late rejection must still report that the action failed, but must not
      // describe an old connection's ownership as the desktop's current state.
      message: needsControl && controlling.current
        ? 'The request was blocked before reaching your computer. Please try again.' : message,
      needsControl: needsControl && !controlling.current,
    };
    setNotices(current => current.some(item => item.message === notice.message && item.workspaceId === workspaceId)
      ? current : [...current, notice]);
  }, []);
  const updateConnection = useCallback((view: ConnectionView) => {
    const next = view.auth === 'signed-in' && view.connected && view.presence?.readOnly === false;
    const regainedControl = next && !controlling.current;
    controlling.current = next;
    if (regainedControl) setNotices(current => current.filter(item => !item.needsControl));
  }, []);
  const updateSnapshot = useCallback((snapshot: Snapshot) => {
    workspaces.current = new Set(snapshot.workspaces.map(workspace => workspace.id));
    setNotices(current => {
      const remaining = current.filter(item => !item.workspaceId || workspaces.current!.has(item.workspaceId));
      return remaining.length === current.length ? current : remaining;
    });
  }, []);
  const dismiss = useCallback((id: number) => setNotices(current => current.filter(item => item.id !== id)), []);
  return [notices, setError, updateConnection, updateSnapshot, dismiss] as const;
}
