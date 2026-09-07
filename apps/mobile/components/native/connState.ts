import * as React from 'react';

/**
 * The connection state machine behind the toast, in a module with no platform twin.
 *
 * `ConnectionToast.android.tsx` cannot import `./ConnectionToast` — Metro resolves the platform
 * extension first, so that specifier resolves back to the twin itself and the module recurses
 * until the stack blows. Anything both sides need lives here instead, the same arrangement as
 * `deck/cardTokens.ts` and `monogramIdentity.ts`. Both files re-export these names, so callers
 * keep importing them from `@/components/native/ConnectionToast` as before.
 *
 * Nothing here draws, and none of it is platform-specific: it is the reading of the socket, which
 * has to be identical on both platforms or the two toasts disagree about the same connection.
 */

export type ConnState =
  | 'healthy'
  | 'connecting'
  | 'daemonOffline'
  | 'unauthorized'
  | 'unreachable'
  | 'otherDevice';

/** Collapse the raw socket/presence signals into one status the UI can debounce + render. */
export function connStateOf(
  status: string,
  daemonConnected: boolean,
  closeCode: number | null,
  yielded?: string | null
): ConnState {
  if (status === 'open' && daemonConnected) return 'healthy'; // socket up AND daemon in the room
  // Parked for another device (#221) — has to outrank everything below, or the moment before
  // the socket actually closes reads as an ordinary 'connecting' and the toast says we're
  // still trying. We aren't: nothing happens here until the human taps Use here.
  if (yielded) return 'otherDevice';
  if (status === 'connecting') return 'connecting';
  if (status === 'open') return 'daemonOffline'; // our socket's up, but the Mac's daemon isn't
  if (closeCode === 4401) return 'unauthorized';
  return 'unreachable';
}

/**
 * Debounce the connection state so a sub-second blip — the daemon restarting, a brief
 * Wi‑Fi hiccup, a reconnect — doesn't flash the toast. The UI only reflects a state once
 * it has held for `ms`; while the socket flaps faster than that, the last stable state
 * stays put. Starts 'healthy' so a fast cold-launch connect never flashes anything.
 */
export function useStableConnState(live: ConnState, ms = 600): ConnState {
  const [stable, setStable] = React.useState<ConnState>('healthy');
  React.useEffect(() => {
    if (live === stable) return;
    const t = setTimeout(() => setStable(live), ms);
    return () => clearTimeout(t);
  }, [live, stable, ms]);
  return stable;
}
