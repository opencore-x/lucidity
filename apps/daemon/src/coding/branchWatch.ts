import { watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';

/** The subset of `fs.watch` we depend on — the seam a test injects a fake through. */
export type WatchFactory = (
  path: string,
  listener: (event: string, filename: string | null) => void,
) => FSWatcher;

export interface BranchWatch {
  stop(): void;
}

/**
 * Watch each repo root's `.git/HEAD` and fire `onChange` (debounced) whenever the checked-out
 * branch could have moved. The daemon uses this to push a fresh `repos` frame the instant the
 * user runs `git checkout`/`switch` on the Mac, so the phone's header stops waiting for its next
 * `repos` poll to notice (#121 follow-up).
 *
 * Watches the `.git` DIRECTORY, not the `HEAD` file: git rewrites HEAD via a temp file + rename on
 * checkout, which invalidates a watch bound to the file's inode — a directory watch survives it,
 * and we filter events down to `filename === 'HEAD'`.
 *
 * Roots are captured once, at start. A repo cloned in later isn't watched until the next daemon
 * restart; the phone's ordinary `repos` fetch (on reconnect / focus) still covers that case, so a
 * missed watch degrades to the old behaviour rather than a bug.
 */
export function watchBranches(
  roots: string[],
  onChange: () => void,
  opts: { debounceMs?: number; watchFactory?: WatchFactory } = {},
): BranchWatch {
  const debounceMs = opts.debounceMs ?? 200;
  const mk = opts.watchFactory ?? (watch as unknown as WatchFactory);
  const watchers: FSWatcher[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const fire = () => {
    if (timer) clearTimeout(timer);
    // Coalesce the burst git makes on one checkout, then read the settled branch once.
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, debounceMs);
  };

  for (const root of roots) {
    try {
      const w = mk(join(root, '.git'), (_event, filename) => {
        // `null` filename happens on platforms that don't report one — fire rather than miss it.
        if (filename === 'HEAD' || filename === null) fire();
      });
      // A repo that later vanishes must not take the daemon down with an unhandled watcher error.
      w.on?.('error', () => {});
      watchers.push(w);
    } catch {
      // `.git` missing, or a file not a dir (a linked worktree) — skip; the poll path covers it.
    }
  }

  return {
    stop() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      for (const w of watchers) {
        try {
          w.close();
        } catch {
          // already closed / gone
        }
      }
      watchers.length = 0;
    },
  };
}
