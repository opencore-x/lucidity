import type { Snapshot } from '../src/protocol';

/**
 * The main process sends the whole workbench, every worktree's transcript included, whenever
 * anything might have changed, and about half of those pushes carry nothing new apart from
 * `revision`. Showing a fresh copy anyway re-renders the whole window for each one, so the window
 * keeps the snapshot it has when this returns true.
 */
export function sameSnapshotContent(left: Snapshot, right: Snapshot): boolean {
  const { revision: _left, ...a } = left;
  const { revision: _right, ...b } = right;
  return sameJsonValue(a, b);
}

export function sameJsonValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    if (a.length !== other.length) return false;
    for (let index = 0; index < a.length; index++) if (!sameJsonValue(a[index], other[index])) return false;
    return true;
  }
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) if (!Object.hasOwn(right, key) || !sameJsonValue(left[key], right[key])) return false;
  return true;
}
