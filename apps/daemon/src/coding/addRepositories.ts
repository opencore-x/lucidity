import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import { z } from 'zod';
import { promisify } from 'node:util';
import type { DaemonConfig } from '../config.js';
import { listAllowlist } from './discover.js';

const git = promisify(execFile);

const inputSchema = z.object({ paths: z.array(z.string().min(1).max(4096)).min(1).max(20) }).strict();
const entriesSchema = z.array(z.object({ id: z.string().min(1), path: z.string().min(1) }));
const canonical = (path: string) => realpathSync.native(path);
const key = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;

/** Called only through the authenticated local endpoint after native folder selection. */
export async function addRepositories(config: DaemonConfig, configPath: string, input: unknown) {
  const { paths } = inputSchema.parse(input);
  const selected = [...new Set(await Promise.all(paths.map(async path => {
    if (!isAbsolute(path)) throw Error('Choose an absolute repository folder.');
    const resolved = canonical(path);
    let root: string;
    try { root = (await git('git', ['-C', resolved, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 5_000, windowsHide: true, env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))) })).stdout.trim(); }
    catch { throw Error(`${basename(resolved)} is not a Git checkout. Choose its repository folder.`); }
    if (key(canonical(root)) !== key(resolved)) throw Error(`Choose the repository root for ${basename(resolved)}.`);
    return resolved;
  })))];
  const raw = JSON.parse(readFileSync(configPath, 'utf8'));
  if (!raw || Array.isArray(raw) || raw.apiKey !== config.apiKey || raw.apiUrl !== config.apiUrl)
    throw Error('Computer configuration changed. Restart Lucidity before adding repositories.');
  const repos = entriesSchema.parse(raw.repos ?? []);
  const existing = listAllowlist({ repos, repoRoots: config.repoRoots });
  const byPath = new Map(existing.map(repo => {
    try { return [key(canonical(repo.path)), repo] as const; } catch { return [key(repo.path), repo] as const; }
  }));
  const added = selected.map(path => {
    const known = byPath.get(key(path));
    if (known) return known;
    const slug = basename(path).replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 60) || 'repository';
    const id = `local/${createHash('sha256').update(key(path)).digest('hex').slice(0, 12)}/${slug}`;
    if (existing.some(repo => repo.id === id)) throw Error('Repository identity conflict. Your configuration was not changed.');
    const repo = { id, path }; repos.push(repo); byPath.set(key(path), repo); return repo;
  });
  const temporary = `${configPath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify({ ...raw, repos }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, configPath);
  } finally { try { unlinkSync(temporary); } catch { /* already moved */ } }
  config.repos = repos;
  return added;
}
