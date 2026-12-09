import { useEffect, useState, type ReactNode } from 'react';

/** How long a send may take before the chat names what it is waiting on. */
export const NOTICE_DELAY_MS = 3_000;

/** Shows `fallback` until this has been mounted for NOTICE_DELAY_MS. */
export function HeldNotice({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), NOTICE_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return <>{visible ? children : fallback}</>;
}
