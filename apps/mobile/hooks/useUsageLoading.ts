import * as React from 'react';
import type { UsageSection } from '../lib/aiUsage';

const FALLBACK_MS = 6_000;

/** Wait for every missing reading, then reveal partial results if a provider stalls. */
export function useUsageLoading(open: boolean, sections: UsageSection[], account: string | null | undefined) {
  const pending = open && sections.some(section => section.loading && !section.data);
  const [gate, setGate] = React.useState({ pending, account, expired: false });
  const sameRequest = gate.pending === pending && gate.account === account;
  if (!sameRequest) setGate({ pending, account, expired: false });

  React.useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setGate({ pending, account, expired: true }), FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [pending, account]);

  return pending && !(sameRequest && gate.expired);
}
