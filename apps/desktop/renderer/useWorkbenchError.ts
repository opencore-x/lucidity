import { useCallback, useRef, useState } from 'react';
import type { ConnectionView } from '../src/protocol';

// Older relays return only a message, so recognize their exact ownership error
// as well as the desktop's preflight rejection. Do not classify other failures.
const controlErrors = new Set([
  'This device is observing. Choose Use here before controlling AI work.',
  'Choose “Use on this device” before making changes.',
]);

export function useWorkbenchError() {
  const [notice, setNotice] = useState({ message: '', needsControl: false });
  const controlling = useRef(false);
  const setError = useCallback((message: string) => {
    const needsControl = controlErrors.has(message);
    setNotice({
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
  return [notice.message, setError, updateConnection] as const;
}
