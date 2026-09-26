import { useEffect, useEffectEvent, useRef } from 'react';
import type { FastHandoff } from '@/lib/fastHandoff';

/** Claim the source event before sending, including when React replays an effect. */
export function useAutoHandoff(enabled: boolean, handoff: FastHandoff | undefined, transfer: (handoff: FastHandoff) => void) {
  const transferred = useRef<string | null>(null);
  const send = useEffectEvent(() => {
    if (!handoff || transferred.current === handoff.eventId) return;
    transferred.current = handoff.eventId;
    transfer(handoff);
  });
  useEffect(() => {
    if (enabled) send();
  }, [enabled, handoff?.eventId]);
}
