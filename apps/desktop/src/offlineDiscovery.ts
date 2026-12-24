import { uuidv7 } from 'uuidv7';
import type { DiscoveredWorkspace } from '@lucidity/shared';
import type { HostReadRequest, HostReadResult } from './hostReadClient.js';

/** A grant names one conversation today; stop well before an unbounded listing. */
export const OFFLINE_DISCOVERY_PAGES = 5;

type Reader = { read(request: HostReadRequest, signal: AbortSignal): Promise<HostReadResult> };
type History = Extract<Extract<HostReadResult, { status: 'ready' }>['response'], { kind: 'workspaces' }>['snapshot'];
type Closed = { status: 'unavailable' } | { status: 'denied' };

export type OfflineDiscovery = Closed | { status: 'ready'; computerId: string; workspaces: DiscoveredWorkspace[] };
export type OfflineStartup = Closed | { status: 'empty'; computerId: string } |
  { status: 'ready'; computerId: string; selection: DiscoveredWorkspace; history: History };

const denied = { status: 'denied' } as const;

/** List what this Desktop's same-computer grant covers, starting from nothing saved. */
export async function discoverOfflineWorkspaces(reader: Reader, signal: AbortSignal): Promise<OfflineDiscovery> {
  const workspaces: DiscoveredWorkspace[] = [];
  let computerId: string | undefined;
  let after: string | undefined;
  for (let page = 0; page < OFFLINE_DISCOVERY_PAGES; page++) {
    if (signal.aborted) return denied;
    const result = await reader.read({ id: uuidv7(), kind: 'discoverWorkspaces', ...(after ? { page: { after } } : {}) }, signal);
    if (signal.aborted) return denied;
    if (result.status !== 'ready') return result;
    if (result.response.kind !== 'workspaceDiscovery' || (computerId && result.computerId !== computerId)) return denied;
    computerId = result.computerId;
    workspaces.push(...result.response.workspaces);
    after = result.response.next;
    if (!after) break;
  }
  return { status: 'ready', computerId: computerId!, workspaces };
}

/**
 * Cold startup with an empty cache: discover, choose, then read that conversation at the
 * discovered revision. A saved choice is kept only if the grant still lists it. Its saved
 * revision is never sent; a conversation changed since then is read at its current revision.
 * Any denial ends the attempt without another route or a retry.
 */
export async function selectOfflineConversation(reader: Reader, options: {
  preferred?: Pick<DiscoveredWorkspace, 'repoId' | 'workerId'>;
  signal: AbortSignal;
}): Promise<OfflineStartup> {
  const { preferred, signal } = options;
  const discovered = await discoverOfflineWorkspaces(reader, signal);
  if (discovered.status !== 'ready') return discovered;
  const { computerId, workspaces } = discovered;
  const selection = workspaces.find(workspace => preferred && workspace.repoId === preferred.repoId &&
    workspace.workerId === preferred.workerId) ?? workspaces[0];
  if (signal.aborted) return denied;
  if (!selection) return { status: 'empty', computerId };
  const { repoId, workerId, revision } = selection;
  const result = await reader.read({ id: uuidv7(), kind: 'workspaces', command: {
    action: 'history', repoId, revision, ...(workerId ? { workerId } : { checkout: true as const }),
  } }, signal);
  if (signal.aborted) return denied;
  if (result.status !== 'ready') return result;
  if (result.computerId !== computerId || result.response.kind !== 'workspaces') return denied;
  return { status: 'ready', computerId, selection: { ...selection }, history: result.response.snapshot };
}
