import { codeConnectionDetails } from '@lucidity/shared';
import type { ConnectionView, Workspace } from '../src/protocol';
import './codeConnectionDetails.css';

export type CodeConnectionContext = {
  accountId: string;
  computerId?: string;
  workspace?: Pick<Workspace, 'provider' | 'canSend' | 'canQueue' | 'directSend' | 'exclusiveAccount'>;
  reconnecting?: boolean;
};

export function CodeConnectionDetails({ view, context, now, status }: {
  view: ConnectionView;
  context: CodeConnectionContext;
  now: number;
  status?: 'healthy' | 'unstable' | 'unreachable' | 'unknown';
}) {
  const computer = view.presence?.computer === null ? undefined : view.presence?.computer?.id ?? context.computerId ?? view.localComputerId;
  const current = view.account?.id === context.accountId && view.auth === 'signed-in' &&
    (!context.computerId || computer === context.computerId);
  const workspace = current ? context.workspace : undefined;
  const restricted = workspace?.exclusiveAccount && workspace.exclusiveAccount.state !== 'ready';
  const rows = codeConnectionDetails({
    identity: current ? view.signInRequired ? 'revoked' : 'current' : 'unknown',
    relay: current ? view.connected ? 'connected' : context.reconnecting ? 'reconnecting' : 'disconnected' : 'unknown',
    presence: current ? view.presence : undefined,
    direct: current ? view.directReadEvidence : undefined,
    provider: current ? workspace?.provider ?? view.presence?.runtime?.defaults.code : undefined,
    sending: restricted || workspace?.canSend === false ? 'restricted'
      : workspace?.canSend && view.workReady !== false ? 'allowed' : undefined,
  }, now);
  if (status) {
    rows.splice(2, 0, { label: 'Status', value: { healthy: 'Stable', unstable: 'Unstable',
      unreachable: 'Unreachable', unknown: 'Not yet observed' }[status] });
    if (status === 'unstable' && view.connected && view.presence?.daemonConnected) rows[1]!.value = 'Repeated reconnects';
    if (status === 'unreachable' && rows[0]!.value === 'Reachability unknown') rows[0]!.value = 'Unavailable through relay';
    const sending = rows.at(-1)!;
    if (!view.signInRequired && workspace?.directSend && (!view.connected || !view.presence?.daemonConnected))
      sending.value = workspace.directSend === 'same-host' ? 'Can try sending on this Mac' : 'Can try sending over Wi-Fi';
    else if (!view.signInRequired && workspace?.canQueue && !workspace.canSend)
      sending.value = 'Can queue for reconnect';
    else if (status === 'unstable' && sending.value === 'Available') sending.value = 'Available · may be delayed';
  }
  return <dl className="code-connection-details" aria-label="Code connection status">
    {rows.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd className={
      label === 'Status' || (label === 'Sending' && value === 'Available · may be delayed')
        ? `connection-health-${status}` : undefined}>{value}</dd></div>)}
  </dl>;
}
