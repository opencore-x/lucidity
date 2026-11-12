import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { git } from './files.js';

/** Both locations must already be Git checkouts of the same repository. */
export async function existingWorkspace(repo: string, folder: string, branch: string): Promise<string> {
  const [root, selected] = await Promise.all([realpath(repo), realpath(folder)]);
  const top = await realpath((await git(selected, ['rev-parse', '--show-toplevel'])).trim());
  if (top !== selected) throw new Error('The saved folder is no longer a Git workspace root.');
  const common = async (cwd: string) => realpath(path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-common-dir'])).trim()));
  if (await common(root) !== await common(selected)) throw new Error('The saved folder belongs to a different repository.');
  const actual = (await git(selected, ['branch', '--show-current'])).trim() || 'detached';
  if (actual !== branch) throw new Error('The saved branch changed. Restore or review the original workspace before continuing.');
  // Provider session stores can key by the spelling of cwd. Validate the real
  // location, but retain the path the old host used (including macOS aliases).
  return path.resolve(folder);
}
