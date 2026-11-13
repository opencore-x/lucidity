import { useEffect, useState } from 'react';
import type { Workspace } from '../src/protocol';

type Row = { workspace: Workspace; phase?: 'enter' | 'exit'; until?: number };
type State = { source: Workspace[]; rows: Row[]; initialized: boolean };
export const WORKSPACE_MOTION_MS = 420;

export function reconcileWorkspaceRows(previous: Row[], workspaces: Workspace[], now: number): Row[] {
  const current = new Map(workspaces.map(workspace => [workspace.id, workspace]));
  const retained = previous.map(row => {
    const workspace = current.get(row.workspace.id);
    current.delete(row.workspace.id);
    if (workspace) return { workspace, ...(row.phase === 'exit' ? {} : { phase: row.phase, until: row.until }) };
    return row.phase === 'exit' ? row : { ...row, phase: 'exit' as const, until: now + WORKSPACE_MOTION_MS };
  });
  return [...retained, ...[...current.values()].map(workspace => ({ workspace, phase: 'enter' as const, until: now + WORKSPACE_MOTION_MS }))];
}

export function useWorkspaceMotion(workspaces: Workspace[]) {
  const [state, setState] = useState<State>(() => ({ source: workspaces, rows: workspaces.map(workspace => ({ workspace })), initialized: workspaces.length > 0 }));
  let rows = state.rows;
  if (state.source !== workspaces) {
    rows = state.initialized ? reconcileWorkspaceRows(state.rows, workspaces, Date.now()) : workspaces.map(workspace => ({ workspace }));
    setState({ source: workspaces, rows, initialized: state.initialized || workspaces.length > 0 });
  }
  useEffect(() => {
    const deadlines = state.rows.flatMap(row => row.until === undefined ? [] : [row.until]);
    if (!deadlines.length) return;
    const timer = setTimeout(() => setState(current => ({ ...current,
      rows: current.rows.flatMap(row => !row.until || row.until > Date.now() ? [row]
        : row.phase === 'exit' ? [] : [{ workspace: row.workspace }]),
    })), Math.max(0, Math.min(...deadlines) - Date.now()));
    return () => clearTimeout(timer);
  }, [state.rows]);
  return rows;
}
