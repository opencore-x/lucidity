import { DaemonConfigPatchSchema, HarnessRequestSchema } from './schemas/harness.js';
import { ProviderAccountCommandSchema } from './providerAccounts.js';
import type { RelayCapabilities } from './computer.js';

/** The relay describes itself with the same schemas it checks requests against, so the two cannot drift. */
export function describeRelayCapabilities(): RelayCapabilities {
  return {
    kinds: HarnessRequestSchema.options.map((option) => option.shape.kind.value),
    configFields: Object.keys(DaemonConfigPatchSchema.shape),
    providerAccounts: Object.fromEntries(ProviderAccountCommandSchema.options.map((option) =>
      [option.shape.action.value, Object.keys(option.shape).filter((field) => field !== 'action')])),
  };
}

/**
 * Whether the relay keeps a provider-account action, or one of its fields. Undefined means the relay
 * is too old to say, and the caller should try the action and treat a rejection as the answer.
 */
export function relayKeepsProviderAction(relay: RelayCapabilities | undefined, action: string, field?: string): boolean | undefined {
  if (!relay) return undefined;
  const fields = relay.providerAccounts[action];
  if (!fields) return false;
  return field === undefined || fields.includes(field);
}

export function relayAcceptsKind(relay: RelayCapabilities | undefined, kind: string): boolean | undefined {
  return relay ? relay.kinds.includes(kind) : undefined;
}

/**
 * One-year tokens need the relay to accept `saveToken` and to keep `method` on `login`. Without
 * `method` a relay quietly turns "create a token" into a browser sign-in.
 */
export function relayHandlesTokens(relay: RelayCapabilities | undefined): boolean | undefined {
  const needs = [relayKeepsProviderAction(relay, 'saveToken'), relayKeepsProviderAction(relay, 'login', 'method')];
  if (needs.includes(false)) return false;
  return needs.every((answer) => answer === true) ? true : undefined;
}
