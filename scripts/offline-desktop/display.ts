import { AccountRoutes, type ExclusiveAccount, type RouteTarget } from '../../apps/desktop/src/exclusiveAccount.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';

type ListRoutes = Parameters<AccountRoutes['refresh']>[1];

function routeKey(target: RouteTarget) {
  return JSON.stringify([target.id, target.repoId, target.workerId, target.revision, target.session]);
}

/** Test-only policy for projecting an already verified pairing through a transport gap. */
export function offlineDisplay(target: RouteTarget, list: ListRoutes, publish: (view: ConnectionView) => void) {
  let routes = new AccountRoutes();
  let accountId: string | undefined;
  let presence: NonNullable<ConnectionView['presence']> | undefined;
  let label: { key: string; account: ExclusiveAccount } | undefined;
  let online = false, generation = 0;
  let refresh: Promise<void> | undefined;
  let mode: 'reset' | 'reconnect' | undefined;

  function observe(view: ConnectionView) {
    const account = view.auth === 'signed-in' ? view.account?.id : undefined;
    const computer = view.presence?.computer?.id;
    if (account !== accountId || (computer && presence?.computer?.id !== computer)) {
      routes.disconnect();
      routes = new AccountRoutes();
      generation++;
      accountId = account;
      presence = label = undefined;
      online = false;
    }
    if (!account || !computer || !view.connected || !view.presence?.daemonConnected || view.workReady === false) {
      routes.disconnect();
      generation++;
      online = false;
      // A previously verified pairing is only a display identity during the gap.
      // It must never make Settings connected or enable a write.
      publish({ ...view, connected: false, workReady: false, presence: presence
        ? { ...presence, daemonConnected: false, readOnly: true }
        : account && computer ? { ...view.presence!, daemonConnected: false, readOnly: true } : null });
      return;
    }
    if (!online) {
      const started = ++generation;
      mode = presence ? 'reconnect' : 'reset';
      presence = view.presence;
      online = true;
      refresh = routes.refresh([target], list, mode).then(() => {
        if (generation !== started) return;
        const resolved = routes.get(target);
        if (resolved?.state === 'unavailable') return;
        label = resolved?.id && resolved.label ? { key: routeKey(target), account: resolved } : undefined;
      });
    }
    publish(view);
  }

  return {
    observe,
    settled: () => refresh,
    recheckMode: () => mode,
    authorization: (candidate: RouteTarget) => online ? routes.get(candidate) : undefined,
    label(candidate: RouteTarget): ExclusiveAccount | undefined {
      if (label?.key !== routeKey(candidate)) return;
      const resolved = online ? routes.get(candidate) : undefined;
      return resolved?.state === 'ready' ? resolved : { ...label.account, label: `${label.account.label} (checking)`, state: 'checking' };
    },
  };
}
