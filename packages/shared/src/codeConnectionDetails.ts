import type { DirectReadEvidence } from './codeReadRoutes.js';
import type { ComputerPresence, ComputerProvider } from './computer.js';

export type CodeConnectionInput = {
  identity: 'current' | 'unknown' | 'revoked';
  relay: 'connected' | 'reconnecting' | 'disconnected' | 'unknown';
  presence?: ComputerPresence | null;
  presenceFresh?: boolean;
  direct?: readonly DirectReadEvidence[];
  provider?: ComputerProvider;
  sending?: 'allowed' | 'restricted';
};

export type CodeConnectionDetail = {
  label: string;
  value: string;
};

export function codeConnectionDetails(input: CodeConnectionInput, now = Date.now()): CodeConnectionDetail[] {
  const { identity, relay, provider } = input;
  const presence = identity === 'current' ? input.presence : undefined;
  const direct = identity === 'current' ? input.direct ?? [] : [];
  const live = !!presence && relay === 'connected' && input.presenceFresh !== false;
  const verified = direct.filter(item => item.state === 'verified' && (item.verifiedUntil ?? 0) > now);
  const computer = identity === 'revoked' ? 'Access needs verification'
    : verified.some(item => item.route === 'same-host') ? 'Verified on this computer'
    : verified.some(item => item.route === 'lan') ? 'Verified on local network'
    : live && presence.daemonConnected ? 'Connected through relay'
    : direct.some(item => item.state === 'denied') ? 'Local access could not be verified'
    : direct.some(item => item.state === 'verified') ? 'Last local check is stale'
    : live && presence.computer === null ? 'No computer paired'
    : live && presence.computer ? 'Unavailable through relay'
    : 'Reachability unknown';

  const health = live && presence.daemonConnected && presence.runtime && provider ? presence.runtime.providers[provider] : undefined;
  const providerStatus = health?.accountScoped ? 'Checked when you send'
    : health?.auth === 'checking' ? 'Checking…'
    : health?.auth === 'login_required' || health?.problem === 'login' ? 'Sign-in required'
    : health?.allowance === 'exhausted' || health?.problem === 'allowance' ? 'Allowance used up'
    : health?.problem === 'unavailable' ? 'Check failed'
    : health?.auth === 'authenticated' && health.allowance === 'available' ? 'Ready'
    : health?.auth === 'authenticated' ? 'Signed in · allowance unknown'
    : !live && presence?.runtime ? 'Last check is stale'
    : 'Readiness unknown';

  // Only the existing client capability can confirm sending. Reachability and
  // the provider's status can never establish it on their own.
  const sending = identity === 'revoked' ? 'Access needs verification'
    : !live || !presence.daemonConnected ? 'Send access unconfirmed'
    : presence.readOnly ? 'Another device has control'
    : input.sending === 'allowed' ? 'Available'
    : input.sending === 'restricted' ? 'Unavailable here'
    : 'Send access unconfirmed';

  const cloud = relay === 'connected' ? 'Relay connected · sync unverified'
    : relay === 'reconnecting' ? 'Relay reconnecting'
    : relay === 'disconnected' ? 'Relay disconnected'
    : 'Sync unverified';
  return [
    { label: 'Computer', value: computer },
    { label: 'Cloud sync', value: cloud },
    { label: provider && presence ? (provider === 'claude' ? 'Claude' : 'Codex') : 'Provider', value: providerStatus },
    { label: 'Sending', value: sending },
  ];
}
