import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';

const git = (root, args, input) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });

/** The commit, tree and every changed file with a hash of its content, so a later comparison can
 * say which file moved. `commit`, `tree` and `dirty` are what the pack report records. */
export function sourceSnapshot(root) {
  const entries = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0').filter(Boolean);
  const changed = [];
  for (let i = 0; i < entries.length; i++) {
    const status = entries[i].slice(0, 2);
    changed.push({ path: entries[i].slice(3), status: status.trim() || '?' });
    if (status[0] === 'R' || status[0] === 'C') i++; // The original path follows a rename or copy.
  }
  const present = changed.filter(({ path }) => {
    try { return lstatSync(join(root, path)).isFile(); } catch { return false; }
  });
  let hashes = [];
  if (present.length) {
    try { hashes = git(root, ['hash-object', '--stdin-paths'], `${present.map(({ path }) => path).join('\n')}\n`).trim().split('\n'); }
    catch { hashes = []; }
    if (hashes.length !== present.length) hashes = present.map(({ path }) => git(root, ['hash-object', '--', path]).trim());
  }
  const content = new Map(present.map(({ path }, index) => [path, hashes[index]]));
  const files = Object.fromEntries(changed.map(({ path, status }) => [path, `${status} ${content.get(path) ?? 'absent'}`]));
  return {
    commit: git(root, ['rev-parse', 'HEAD']).trim(),
    tree: git(root, ['rev-parse', 'HEAD^{tree}']).trim(),
    dirty: changed.length > 0,
    files,
  };
}

/** Why two snapshots differ, naming the files, or undefined when nothing moved. */
export function describeSourceChange(before, after) {
  const parts = [];
  if (before.commit !== after.commit) parts.push(`HEAD moved from ${before.commit.slice(0, 8)} to ${after.commit.slice(0, 8)}`);
  const names = [...new Set([...Object.keys(before.files), ...Object.keys(after.files)])].sort()
    .filter(path => before.files[path] !== after.files[path])
    .map(path => {
      if (!after.files[path]) return `${path} went back to the committed version`;
      if (!before.files[path]) return `${path} ${after.files[path].startsWith('?? ') || after.files[path].startsWith('? ') ? 'was created' : 'was edited'}`;
      return `${path} was edited again`;
    });
  if (names.length) parts.push(names.length > 8 ? `${names.slice(0, 8).join(', ')} and ${names.length - 8} more` : names.join(', '));
  if (!parts.length && before.tree === after.tree) return undefined;
  return `Source changed during packaging (${parts.join('; ') || 'the committed tree differs'}); rebuild before distributing`;
}
