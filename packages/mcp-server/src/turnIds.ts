import { readFileSync } from 'node:fs';

export type TurnTool = 'title' | 'summary';

/**
 * Whether a conversation gets this family of per-turn tools. The daemon sets the flag once for
 * the whole conversation, so the server's environment (and a retained provider session's
 * configuration fingerprint) stays the same from one turn to the next.
 */
export function turnToolsEnabled(kind: TurnTool) {
  return process.env[`LUCIDITY_${kind.toUpperCase()}_TOOLS`] === '1';
}

/**
 * The request id of the turn running right now. The daemon rewrites this file at the start of
 * every turn and clears it at the end, so it is read on each call and never cached: a session
 * that stays warm across turns must not keep sending the id of an earlier one.
 */
export function turnRequestId(kind: TurnTool | 'taskSchedule' | 'workerNaming'): string | undefined {
  const path = process.env.LUCIDITY_TURN_IDS_FILE;
  if (!path) return undefined;
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'))?.[kind];
    return typeof value === 'string' && value ? value : undefined;
  } catch {
    return undefined;
  }
}

export const NO_ACTIVE_TURN = 'This tool is only available while the turn that owns it is running.';
