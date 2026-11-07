import { realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { DesktopImportCandidate, WorkspaceCommand, WorkspaceSnapshot } from '@lucidity/shared';
import type { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import type { RuntimeStore } from '../runtimeStore.js';
import type { RepoEntry } from '../config.js';
import { desktopProfiles, importedMessages, legacySession, readLegacyProfile, type LegacyWorkspace, type ProfileLocations } from './legacyProfile.js';

export class DesktopImporter {
  private readonly profiles: ProfileLocations;
  constructor(private readonly options: { registry: WorkspaceRegistry; store: RuntimeStore; repos(): RepoEntry[]; profiles?: ProfileLocations }) {
    this.profiles = options.profiles ?? desktopProfiles();
  }
  private sourceKey(profile: string, sourceId: string): string {
    return createHash('sha256').update(JSON.stringify([profile, this.profiles[profile as keyof ProfileLocations], sourceId])).digest('hex');
  }
  private async repository(workspace: LegacyWorkspace): Promise<string | undefined> {
    const root = await realpath(workspace.repoPath);
    for (const repo of this.options.repos()) {
      try { if (await realpath(repo.path) === root) return repo.id; } catch { /* unavailable allowlist entry */ }
    }
  }
  async command(command: WorkspaceCommand): Promise<WorkspaceSnapshot> {
    if (command.action === 'desktop-import-list') {
      const candidates: DesktopImportCandidate[] = [], errors: string[] = [];
      for (const profile of ['default', 'preview'] as const) {
        const file = this.profiles[profile]; if (!file) continue;
        try {
          const saved = await readLegacyProfile(file);
          for (const workspace of saved.workspaces) {
            let repoId: string | undefined, reason: string | undefined;
            try {
              repoId = await this.repository(workspace); await realpath(workspace.path);
              if (!repoId) reason = 'Add this repository to the paired computer’s coding allowlist before importing.';
            } catch { reason = 'The saved repository or workspace folder is missing. The original profile was kept.'; }
            const receipt = this.options.store.get('desktop-imports', this.sourceKey(profile, workspace.id));
            candidates.push({ profile, sourceId: workspace.id, version: saved.version, title: workspace.name,
              path: workspace.path, repoId, provider: workspace.provider, session: legacySession(workspace).status,
              state: reason ? 'unavailable' : receipt ? 'imported' : ['running', 'needs-approval'].includes(workspace.status) ? 'busy' : 'ready',
              reason, messageCount: workspace.messages.length, queuedCount: workspace.queue.length });
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') errors.push(`${profile}: ${error instanceof Error ? error.message : 'Could not read this desktop profile.'}`);
        }
      }
      return { workers: [], desktopImports: candidates, desktopImportErrors: errors };
    }
    if (command.action !== 'desktop-import' || !command.desktopImport) throw new Error('Select an existing desktop workspace to import.');
    const selection = command.desktopImport;
    const file = this.profiles[selection.profile]; if (!file) throw new Error('This desktop profile is not available on the paired computer.');
    const saved = await readLegacyProfile(file);
    if (saved.version !== selection.version) throw new Error('The old desktop profile changed. Refresh the import preview before continuing.');
    const workspace = saved.workspaces.find((item) => item.id === selection.sourceId);
    if (!workspace) throw new Error('This workspace is no longer in the old desktop profile.');
    if (['running', 'needs-approval'].includes(workspace.status) && !selection.confirmStopped)
      throw new Error('Close the old desktop host, then confirm it has stopped before importing an interrupted turn.');
    const repoId = await this.repository(workspace);
    if (!repoId) throw new Error('This repository is not allowlisted on the paired computer.');
    const session = legacySession(workspace);
    if (selection.sessionPolicy === 'resume' && !session.resume) throw new Error('No compatible session was recorded. Choose transcript continuation explicitly.');
    const sourceKey = this.sourceKey(selection.profile, workspace.id);
    // A v7-shaped deterministic identity gives retry-safe import without reusing
    // the old local store's v4 IDs as daemon worker identities.
    const workerId = workspace.isolated ? `${sourceKey.slice(0, 8)}-${sourceKey.slice(8, 12)}-7${sourceKey.slice(13, 16)}-8${sourceKey.slice(17, 20)}-${sourceKey.slice(20, 32)}` : undefined;
    const messages = importedMessages(workspace, sourceKey);
    const notices = [
      'The original desktop profile, branch and files were preserved. Imported worktrees remain in their original folders.',
      selection.sessionPolicy === 'resume'
        ? 'The recorded provider session will be resumed at its original folder. Provider retention is unverified; a failed resume will be reported without starting a fresh session.'
        : 'You chose a new provider session with the saved transcript as context. This does not restore the provider’s original session memory.',
      ...(workspace.queue.length ? ['Old queued prompts were retained as transcript notes and will not execute automatically.'] : []),
      ...(!workerId ? ['An existing Main provider session takes precedence; importing never replaces its active conversation.'] : []),
    ];
    messages.push({ id: `${sourceKey}:import`, role: 'notice', text: notices.join('\n') });
    const transcript = messages.map((message) => `${message.role}:\n${message.text}`).join('\n\n').slice(-100_000);
    const result = await this.options.registry.adoptDesktop({ sourceKey,
      sourceVersion: createHash('sha256').update(JSON.stringify([workspace, selection.sessionPolicy])).digest('hex'),
      sourceId: workspace.id, repoId, workerId, path: workspace.path, branch: workspace.branch,
      title: workspace.name, baseRef: workspace.baseBranch, baseSha: workspace.baseSha,
      resume: selection.sessionPolicy === 'resume' ? session.resume : undefined,
      context: selection.sessionPolicy === 'transcript' ? { provider: workspace.provider, transcript } : undefined,
      messages, runCommand: workspace.runCommand ?? '',
    });
    return { ...this.options.registry.snapshot(), desktopImportResult: {
      sourceId: workspace.id, repoId: result.repoId, workerId: result.workerId, checkout: !result.workerId, notices,
    } };
  }
}
