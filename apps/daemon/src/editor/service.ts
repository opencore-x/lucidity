import { WORKSPACE_IO_READ_ACTIONS, WorkspaceIOCommandSchema, type WorkspaceIOCommand } from '@lucidity/shared';
import type { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import type { RuntimeStore } from '../runtimeStore.js';
import type { LaneQueue } from '../queue.js';
import type { WorkAdmission } from '../updates/admission.js';
import { WorkspaceFiles } from './files.js';
import { FileActions } from './fileActions.js';
import { GitActions } from './gitActions.js';
import { WorkspaceTerminals } from './terminals.js';
import { ShellCommands } from './shellCommands.js';

type Scope = Pick<WorkspaceIOCommand, 'repoId' | 'workerId' | 'checkout'>;
export class WorkspaceEditor {
  private readonly files: WorkspaceFiles;
  private readonly actions: FileActions;
  private readonly git: GitActions;
  readonly terminals: WorkspaceTerminals;
  readonly shell: ShellCommands;
  private readonly unguard: () => void;
  constructor(private readonly options: {
    directory: string; registry: WorkspaceRegistry; store: RuntimeStore;
    lanes: LaneQueue; allowInPlace(): boolean; terminals?: WorkspaceTerminals;
    admission?: WorkAdmission;
  }) {
    this.files = new WorkspaceFiles(options.directory, (id) => options.registry.editorWorkspace(JSON.parse(id) as Scope));
    this.actions = new FileActions(this.files); this.git = new GitActions(this.files);
    this.terminals = options.terminals ?? new WorkspaceTerminals({ admission: options.admission });
    this.shell = new ShellCommands(options.store, options.admission);
    this.unguard = options.registry.guardEditorLifetime((repoId, workerId) => {
      const id = JSON.stringify({ repoId, ...(workerId ? { workerId } : { checkout: true }) });
      return this.terminals.hasRunning(id) || this.shell.hasRunning(id);
    });
  }
  close(): void { this.shell.close(); this.terminals.close(); this.unguard(); }
  async command(input: WorkspaceIOCommand): Promise<unknown> {
    const command = WorkspaceIOCommandSchema.parse(input);
    const { repoId, workerId, checkout, operation: op } = command;
    const scope = { repoId, ...(workerId ? { workerId } : { checkout: true }) };
    const id = JSON.stringify(scope);
    const readOnly = WORKSPACE_IO_READ_ACTIONS.has(op.action);
    const allowPending = readOnly || ['terminalWrite', 'terminalResize', 'stopRun', 'shellStop'].includes(op.action);
    const workspace = this.options.registry.editorWorkspace(scope, allowPending);
    if ('kind' in op) this.terminals.assertWorkspace(id, workspace.path, op.kind);
    if (!readOnly && op.action !== 'shellStop' && checkout && !this.options.allowInPlace()) throw new Error('Main checkout editing is disabled on this computer.');
    const settingsKey = JSON.stringify([id, workspace.path]);
    const runCommand = () => this.options.store.get<string>('editor-run-commands', settingsKey) ?? '';
    const run = async (): Promise<unknown> => {
      switch (op.action) {
        case 'info': return { path: workspace.path, runCommand: runCommand() };
        case 'files': return this.files.files(id);
        case 'read': return op.format === 'image' ? this.files.imagePreview(id, op.path) : this.files.read(id, op.path);
        case 'save': return this.files.save(id, op.path, op.text, op.version);
        case 'createFile': return this.actions.create(id, op.path);
        case 'createFolder': return this.actions.createFolder(id, op.path);
        case 'renameFile': return this.actions.rename(id, op.path, op.next);
        case 'deleteFile': return this.actions.remove(id, op.path, op.version);
        case 'restoreFile': return this.actions.restore(id, op.recoveryId);
        case 'search': return this.actions.search(id, op.query);
        case 'changes': return this.files.changes(id);
        case 'diff': return this.files.diff(id, op.path, op.committed);
        case 'commit': return this.git.commit(id, op.message, op.files);
        case 'push': return this.git.push(id);
        case 'pullRequest': return this.git.pullRequest(id, op.title, op.body, op.base);
        case 'runSettings': this.options.store.set('editor-run-commands', settingsKey, op.command); return { runCommand: op.command };
        case 'terminalOpen': return this.terminals.open(id, workspace.path, op.cols, op.rows, op.kind);
        case 'terminalRead': return this.terminals.read(id, op.kind, op.generation, op.cursor);
        case 'terminalWrite': this.terminals.write(id, op.kind, op.generation, op.data); return null;
        case 'terminalResize': this.terminals.resize(id, op.kind, op.generation, op.cols, op.rows); return null;
        case 'terminalRestart': return this.terminals.restart(id, workspace.path, op.cols, op.rows);
        case 'run': return this.terminals.run(id, workspace.path, runCommand());
        case 'stopRun': this.terminals.stopRun(id); return null;
        case 'shellReceipt':
          if (op.expectedRevision !== workspace.revision) return { state: 'conflict', id: op.id, revision: workspace.revision };
          return this.shell.receipt(id, workspace.path, workspace.revision, op.id, op.command);
        case 'shellList': return this.shell.list(id, workspace.revision);
        case 'shellStart': {
          const current = this.options.registry.editorWorkspace(scope);
          if (op.expectedRevision !== undefined && op.expectedRevision !== current.revision)
            throw new Error('The conversation changed before this command arrived.');
          return this.shell.start(id, current.path, current.revision, op.id, op.command);
        }
        case 'shellStop': this.shell.stop(id, op.id); return null;
      }
    };
    if (readOnly) return run();
    const locked = () => this.options.registry.withEditorWorkspace(scope, run, allowPending);
    if (['commit', 'push', 'pullRequest'].includes(op.action)) {
      if (workspace.status === 'running') throw new Error('Finish or cancel active and queued turns before changing Git history.');
      return this.options.lanes.run(`room:code:${repoId}${workerId ? `:${workerId}` : ''}`, locked);
    }
    return locked();
  }
}
