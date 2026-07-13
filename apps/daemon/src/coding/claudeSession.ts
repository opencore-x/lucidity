import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Whether Claude Code still has an on-disk session for `sessionId` runnable from `cwd`.
 *
 * Claude Code stores each session as `~/.claude/projects/<key>/<session-id>.jsonl`, where
 * `<key>` is the ABSOLUTE cwd with every `/` and `.` rewritten to `-` (e.g.
 * `/Users/x/.lucidity/worktrees/osm` → `-Users-x--lucidity-worktrees-osm`). A `--resume`
 * that points at an existing file is a LIVE handle — a slow first token means the session
 * is planning, not that the handle is dead — whereas a missing file is genuinely gone, or
 * was created under a different cwd (a mode switch) and so isn't resumable here anyway,
 * exactly as Claude Code's own cwd-keyed lookup would find.
 *
 * This lets the daemon tell a slow-but-alive resume from a dead one by fact rather than by
 * a first-output timeout, so it never wipes a live conversation to a fresh, memoryless one
 * (#107, monitored in #139). If the encoding ever drifts, this simply reports `false` and the caller keeps its
 * timeout-based bound — the pre-existing behaviour, never worse.
 */
export function claudeSessionExists(cwd: string, sessionId: string, home: string = homedir()): boolean {
  if (!sessionId) return false;
  const key = resolve(cwd).replace(/[/.]/g, '-');
  return existsSync(join(home, '.claude', 'projects', key, `${sessionId}.jsonl`));
}
