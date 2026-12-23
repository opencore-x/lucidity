import { z } from 'zod';

/** Largest discovery page. A lease names at most one history scope today. */
export const WORKSPACE_DISCOVERY_PAGE = 20;

const cursor = z.string().min(1).max(700);
export const WorkspaceDiscoveryPageSchema = z.strictObject({
  limit: z.number().int().min(1).max(WORKSPACE_DISCOVERY_PAGE).optional(),
  after: cursor.optional(),
});
export type WorkspaceDiscoveryPage = z.infer<typeof WorkspaceDiscoveryPageSchema>;

/** What a reader needs to open one authorized conversation: no path, branch or transcript. */
export const DiscoveredWorkspaceSchema = z.strictObject({
  repoId: z.string().min(1).max(300),
  workerId: z.uuidv7().optional(),
  label: z.string().min(1).max(200),
  revision: z.string().min(1).max(256),
}).refine(workspace => !workspace.workerId || workspace.revision === '0', 'Worker history has revision 0.');
export type DiscoveredWorkspace = z.infer<typeof DiscoveredWorkspaceSchema>;

export const WorkspaceDiscoveryReplySchema = z.strictObject({
  kind: z.literal('workspaceDiscovery'),
  requestId: z.uuidv7(),
  workspaces: z.array(DiscoveredWorkspaceSchema).max(WORKSPACE_DISCOVERY_PAGE),
  next: cursor.optional(),
});
export type WorkspaceDiscoveryReply = z.infer<typeof WorkspaceDiscoveryReplySchema>;

type Key = Pick<DiscoveredWorkspace, 'repoId' | 'workerId'>;

/** Main sorts before the Workers of its repository. */
export function discoveryCursor({ repoId, workerId }: Key): string {
  return JSON.stringify([repoId, workerId ?? '']);
}

function parseCursor(value: string): [string, string] | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed) && parsed.length === 2 && parsed.every(part => typeof part === 'string'))
      return parsed as [string, string];
  } catch { /* An unreadable cursor is invalid. */ }
}

function compare(a: [string, string], b: [string, string]) {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
}

const tuple = (workspace: Key): [string, string] => [workspace.repoId, workspace.workerId ?? ''];

/** Serve one bounded page of already authorized entries. Returns undefined for an invalid cursor. */
export function pageDiscovery<T extends Key>(entries: readonly T[], page: WorkspaceDiscoveryPage = {}) {
  const after = page.after === undefined ? undefined : parseCursor(page.after);
  if (page.after !== undefined && !after) return;
  const limit = page.limit ?? WORKSPACE_DISCOVERY_PAGE;
  const sorted = [...entries].sort((a, b) => compare(tuple(a), tuple(b)))
    .filter(entry => !after || compare(tuple(entry), after) > 0);
  const workspaces = sorted.slice(0, limit);
  return { workspaces, ...(sorted.length > limit ? { next: discoveryCursor(workspaces.at(-1)!) } : {}) };
}

/** Reject a reply that does not answer this page: oversized, unordered, repeated or out of range. */
export function matchesDiscoveryPage(reply: WorkspaceDiscoveryReply, page: WorkspaceDiscoveryPage = {}): boolean {
  const after = page.after === undefined ? undefined : parseCursor(page.after);
  if (page.after !== undefined && !after) return false;
  const limit = page.limit ?? WORKSPACE_DISCOVERY_PAGE;
  if (reply.workspaces.length > limit) return false;
  let previous = after;
  for (const workspace of reply.workspaces) {
    const key = tuple(workspace);
    if (previous && compare(key, previous) <= 0) return false;
    previous = key;
  }
  if (reply.next === undefined) return true;
  return reply.workspaces.length === limit && reply.next === discoveryCursor(reply.workspaces.at(-1)!);
}

/** Parse and bound a discovery reply for the request that asked for it. */
export function parseDiscoveryReply(value: unknown, requestId: string, page?: WorkspaceDiscoveryPage) {
  const reply = WorkspaceDiscoveryReplySchema.safeParse(value);
  return reply.success && reply.data.requestId === requestId && matchesDiscoveryPage(reply.data, page) ? reply.data : undefined;
}
