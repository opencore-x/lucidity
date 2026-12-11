import { execFile } from 'node:child_process';
import { appendFile, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { DaemonConfig } from '../config.js';
import { listAllowlist } from './discover.js';

const git = promisify(execFile);

export const LUCIDITY_FOLDER = '.lucidity';
const EXCLUDE_ENTRY = `/${LUCIDITY_FOLDER}/`;

/** Written once into a repository the first time Lucidity adds it. It has to read well to a
 * teammate who finds it in a commit, so it says what the folder is and that sharing is a choice. */
export const LUCIDITY_FOLDER_README = `# .lucidity

This folder holds files for Lucidity, the app that runs coding agents on a computer against this repository. It is where shared agent conventions live, for example how one agent briefs another and how pull requests are reviewed and merged here. Nothing in it is needed to build or run the project.

Lucidity adds it without committing it: it is listed in \`.git/info/exclude\` on the computer that added the repository, so it stays out of \`git status\` until someone decides to share it. A team that wants every person's agents to follow the same conventions can commit the folder, and each person's Lucidity will read the files.

Keep credentials and personal notes out of it.

More about Lucidity: https://lucidity.build/
`;

export type LucidityFolderResult =
  | { created: true }
  | { created: false; reason: 'disabled' | 'exists' | 'tracked' | 'not-a-checkout' | 'failed' };

const run = async (cwd: string, args: string[]) => (await git('git', ['-C', cwd, ...args], {
  encoding: 'utf8', timeout: 5_000, windowsHide: true,
  env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
})).stdout;

const exists = (path: string) => lstat(path).then(() => true, (error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return false;
  throw error;
});

/** The exclude file every worktree of this repository reads, which lives in the common git dir. */
async function excludeFile(repo: string): Promise<string> {
  const common = (await run(repo, ['rev-parse', '--git-common-dir'])).trim();
  return join(isAbsolute(common) ? common : resolve(repo, common), 'info', 'exclude');
}

async function exclude(file: string): Promise<void> {
  const current = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  if (current.split(/\r?\n/).some(line => ['/.lucidity', '/.lucidity/', '.lucidity', '.lucidity/'].includes(line.trim()))) return;
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, `${current && !current.endsWith('\n') ? '\n' : ''}${EXCLUDE_ENTRY}\n`);
}

/**
 * Give a newly added repository a `.lucidity` folder with a README and keep it out of
 * `git status` through `.git/info/exclude`. A folder that is already there, tracked or not,
 * is left entirely alone, and no tracked file is ever written. Any failure is a quiet skip:
 * a repository still works without the folder.
 */
export async function prepareLucidityFolder(repo: string, config: Pick<DaemonConfig, 'lucidityFolder'>): Promise<LucidityFolderResult> {
  if (config.lucidityFolder === false) return { created: false, reason: 'disabled' };
  try {
    const folder = join(repo, LUCIDITY_FOLDER);
    if (await exists(folder)) return { created: false, reason: 'exists' };
    let file: string;
    try {
      file = await excludeFile(repo);
      if ((await run(repo, ['ls-files', '--', LUCIDITY_FOLDER])).trim()) return { created: false, reason: 'tracked' };
    } catch { return { created: false, reason: 'not-a-checkout' }; }
    // Excluded first, so a failure leaves no visible untracked folder behind.
    await exclude(file);
    await mkdir(folder);
    await writeFile(join(folder, 'README.md'), LUCIDITY_FOLDER_README, { flag: 'wx' });
    return { created: true };
  } catch { return { created: false, reason: 'failed' }; }
}

/** The one-shot for repositories added before this existed. Nothing runs it automatically. */
export async function prepareLucidityFolders(config: Pick<DaemonConfig, 'repos' | 'repoRoots' | 'lucidityFolder'>) {
  const results: { id: string; path: string; result: LucidityFolderResult }[] = [];
  for (const repo of listAllowlist(config)) results.push({ id: repo.id, path: repo.path, result: await prepareLucidityFolder(repo.path, config) });
  return results;
}

const WHY: Record<Exclude<LucidityFolderResult, { created: true }>['reason'], string> = {
  disabled: 'turned off by "lucidityFolder": false', exists: 'already has a .lucidity folder', tracked: '.lucidity is tracked by git',
  'not-a-checkout': 'not a git checkout', failed: 'could not be written',
};

/** `lucidity repo-folders`: add the folder to every repository this computer already knows about. */
export async function runRepoFoldersCli(config: Pick<DaemonConfig, 'repos' | 'repoRoots' | 'lucidityFolder'>, out: (line: string) => void = console.log): Promise<number> {
  if (config.lucidityFolder === false) {
    out('"lucidityFolder" is false in config.json, so no folders were created. Remove it or set it to true to continue.');
    return 0;
  }
  const results = await prepareLucidityFolders(config);
  for (const { id, path, result } of results) out(`${result.created ? 'created' : 'skipped'}  ${id}  ${path}${result.created ? '' : `  (${WHY[result.reason]})`}`);
  const created = results.filter(entry => entry.result.created).length;
  out(`Created ${created} of ${results.length} repositories. Each one's .lucidity folder is excluded from git on this computer only.`);
  return 0;
}
