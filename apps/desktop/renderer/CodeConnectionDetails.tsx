import { codeConnectionDetails } from '@lucidity/shared';
import type { ConnectionView, Workspace } from '../src/protocol';
import './codeConnectionDetails.css';

export type CodeConnectionContext = {
  accountId: string;
  computerId?: string;
  workspace?: Pick<Workspace, 'provider' | 'canSend' | 'exclusiveAccount'>;
  reconnecting?: boolean;
};

export function CodeConnectionDetails({ view, context, now }: {
  view: ConnectionView;
  context: CodeConnectionContext;
  now: number;
}) {
  const computer = view.presence?.computer === null ? undefined : view.presence?.computer?.id ?? view.localComputerId;
  const current = view.account?.id === context.accountId && view.auth === 'signed-in' &&
    (!context.computerId || computer === context.computerId);
  const workspace = current ? context.workspace : undefined;
  const restricted = workspace?.exclusiveAccount && workspace.exclusiveAccount.state !== 'ready';
  const rows = codeConnectionDetails({
    identity: current ? view.signInRequired ? 'revoked' : 'current' : 'unknown',
    relay: current ? view.connected ? 'connected' : context.reconnecting ? 'reconnecting' : 'disconnected' : 'unknown',
    presence: current ? view.presence : undefined,
    direct: current ? view.directReadEvidence : undefined,
    provider: workspace?.provider ?? view.presence?.runtime?.defaults.code,
    sending: restricted || workspace?.canSend === false ? 'restricted'
      : workspace?.canSend && view.workReady !== false ? 'allowed' : undefined,
  }, now);
  return <dl className="code-connection-details" aria-label="Code connection status">
    {rows.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}
