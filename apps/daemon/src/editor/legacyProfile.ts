import { readFile, stat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { decodeSession, encodeSession } from '@lucidity/runtime';
import { z } from 'zod';
import type { DesktopImportCandidate, WorkspaceSnapshot } from '@lucidity/shared';
import { git } from './files.js';

export const LegacyWorkspaceSchema = z.object({
  id: z.string().uuid(), name: z.string().min(1).max(200), path: z.string().min(1), repoPath: z.string().min(1),
  branch: z.string(), baseBranch: z.string().optional(), baseSha: z.string().optional(), isolated: z.boolean(),
  provider: z.enum(['claude', 'codex']), model: z.string().optional(), runCommand: z.string().max(2000).optional(),
  sessions: z.object({ claude: z.string().max(10000).optional(), codex: z.string().max(10000).optional() }).default({}),
  messages: z.array(z.object({ id: z.string(), role: z.enum(['user', 'assistant', 'notice']), text: z.string(),
    provider: z.enum(['claude', 'codex']).optional(), at: z.number().optional() })).max(10000),
  queue: z.array(z.object({ id: z.string(), text: z.string() })).max(10000).default([]), status: z.string(),
});
export type LegacyWorkspace = z.infer<typeof LegacyWorkspaceSchema>;
const ProfileSchema = z.object({ version: z.literal(1), workspaces: z.array(LegacyWorkspaceSchema).max(500) });
export type ProfileLocations = Partial<Record<'default' | 'preview', string>>;
export function desktopProfiles(): ProfileLocations {
  const home = homedir();
  const data = process.platform === 'darwin' ? path.join(home, 'Library/Application Support')
    : process.platform === 'win32' ? process.env.APPDATA ?? path.join(home, 'AppData/Roaming')
      : process.env.XDG_CONFIG_HOME ?? path.join(home, '.config');
  return { default: path.join(data, 'Lucidity Code/host/workspaces.json'),
    ...(process.platform === 'darwin' ? { preview: '/private/tmp/lucidity-code-ui-data/host/workspaces.json' } : {}) };
}
export async function readLegacyProfile(file: string): Promise<{ workspaces: LegacyWorkspace[]; version: string }> {
  if ((await stat(file)).size > 16 * 1024 * 1024) throw new Error('This desktop profile exceeds the 16 MB import limit. Its original data was preserved.');
  const bytes = await readFile(file);
  if (bytes.length > 16 * 1024 * 1024) throw new Error('The desktop profile grew during import. Refresh before importing.');
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error('This desktop profile is not valid JSON. Its original data was preserved.'); }
  const profile = ProfileSchema.safeParse(parsed);
  if (!profile.success) throw new Error('This desktop profile has an unsupported format. Its original data was preserved.');
  if (new Set(profile.data.workspaces.map((workspace) => workspace.id)).size !== profile.data.workspaces.length)
    throw new Error('The desktop profile contains duplicate workspace IDs. Its original data was preserved.');
  return { workspaces: profile.data.workspaces, version: createHash('sha256').update(bytes).digest('hex') };
}
export function legacySession(workspace: LegacyWorkspace): { status: DesktopImportCandidate['session']; resume?: string } {
  const value = workspace.sessions[workspace.provider];
  if (!value) return { status: 'missing' };
  try {
    const session = value.startsWith('lucidity-session:') ? decodeSession(value) : { provider: workspace.provider, id: value };
    if (session.provider !== workspace.provider || !/^[a-zA-Z0-9_-]{1,200}$/.test(session.id)) return { status: 'incompatible' };
    return { status: 'recorded', resume: encodeSession(session) };
  } catch { return { status: 'incompatible' }; }
}
/** Both locations must already be Git checkouts of the same repository. */
export async function existingDesktopWorkspace(repo: string, folder: string, branch: string): Promise<string> {
  const [root, selected] = await Promise.all([realpath(repo), realpath(folder)]);
  const top = await realpath((await git(selected, ['rev-parse', '--show-toplevel'])).trim());
  if (top !== selected) throw new Error('The saved folder is no longer a Git workspace root.');
  const common = async (cwd: string) => realpath(path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-common-dir'])).trim()));
  if (await common(root) !== await common(selected)) throw new Error('The saved folder belongs to a different repository.');
  const actual = (await git(selected, ['branch', '--show-current'])).trim() || 'detached';
  if (actual !== branch) throw new Error('The saved branch changed. Restore or review the original workspace before importing.');
  // Provider session stores can key by the spelling of cwd. Validate the real
  // location, but retain the path the old host used (including macOS aliases).
  return path.resolve(folder);
}
export function importedMessages(workspace: LegacyWorkspace, sourceKey: string): NonNullable<WorkspaceSnapshot['legacyMessages']> {
  const messages: NonNullable<WorkspaceSnapshot['legacyMessages']> = workspace.messages.map((message) => ({
    ...message, id: `${sourceKey}:${message.id}`, role: message.role === 'assistant' ? 'lucid' : message.role,
  }));
  for (const queued of workspace.queue) messages.push({ id: `${sourceKey}:queued:${queued.id}`, role: 'notice',
    text: `Unsent follow-up from the old desktop (not queued for execution):\n${queued.text}` });
  if (['running', 'needs-approval', 'interrupted'].includes(workspace.status)) messages.push({
    id: `${sourceKey}:interrupted`, role: 'notice', text: 'The old desktop did not confirm this turn finished. Inspect the existing files before continuing. No prompt or approval was replayed.',
  });
  return messages;
}
