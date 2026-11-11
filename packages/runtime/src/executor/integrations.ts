import type { ExecutorRunInput } from './types.js';

/** Writable coding sessions use the user's provider integrations and permissions. */
export function inheritsCodingIntegrations(input: ExecutorRunInput): boolean {
  return !!input.permissionMode && input.permissionMode !== 'plan' &&
    !input.readTools && !input.noTools && !input.isolateContext;
}
