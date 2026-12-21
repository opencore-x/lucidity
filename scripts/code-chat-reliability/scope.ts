import assert from 'node:assert/strict';

export interface WorkspacePlacement {
  workspace: string;
  requestIds: ReadonlySet<string>;
}

export function desktopPlacement(workspace: string, messages: readonly { id: string }[], reviewRequestId?: string | null): WorkspacePlacement {
  const requestIds = new Set(messages.flatMap(({ id }) => {
    const match = /^(.+):(?:user|reply)$/.exec(id);
    return match ? [match[1]!] : [];
  }));
  if (reviewRequestId) requestIds.add(reviewRequestId);
  return { workspace, requestIds };
}

/** Audit what the client actually placed. Null means the injected ID belongs nowhere. */
export function assertWorkspaceIsolation(rows: readonly WorkspacePlacement[], expected: ReadonlyMap<string, string | null>) {
  const workspaces = new Set(rows.map(row => row.workspace));
  assert.equal(workspaces.size, rows.length, 'duplicate workspace in scope audit');
  for (const workspace of expected.values())
    if (workspace !== null) assert.ok(workspaces.has(workspace), `missing workspace in scope audit: ${workspace}`);
  for (const { workspace, requestIds } of rows) {
    for (const id of requestIds) {
      if (expected.has(id)) assert.equal(workspace, expected.get(id), `request ${id} projected into a foreign workspace`);
    }
  }
  return [...expected.values()].reduce((total, home) => total + rows.length - Number(home !== null), 0);
}
