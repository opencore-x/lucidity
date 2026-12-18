import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import type { ApiClient } from '@lucidity/runtime';
import type { WorkerWorkspace, WorktreeOperation } from '@lucidity/shared';
import { conversationKey, type RuntimeStore } from '../runtimeStore.js';
import type { SavedProviderRun } from '../providerRecovery.js';
import type { AgentMessages } from './agentMessages.js';
import type { WorkspaceRegistry } from './workspaceRegistry.js';
import { currentBranch, headSha } from './worktree.js';

const command = z.strictObject({
  action: z.literal('checkpoint'), sourceId: z.string().regex(/^[a-f0-9]{64}$/),
  repoId: z.string().min(1).max(300), workerId: z.uuidv7(), taskId: z.uuidv7(),
  context: z.string().trim().min(1).max(2000),
});

type Role = { mode: 'direct' | 'orchestrator' | 'worker'; parent?: string };
type Worker = WorkerWorkspace & { sessionCheckout?: boolean; externalDesktop?: boolean };
type Draft = { id: string; lastRequestId: string; updatedAt: string };
type Activity = { hasRunning(scope: string): boolean };
export type CheckpointRuntime = { store: RuntimeStore; editor: { terminals: Activity; shell: Activity } };

const pending = new Set<string>();

export async function checkpointWorker(input: unknown, deps: CheckpointRuntime & {
  workspaces: WorkspaceRegistry; agents: Pick<AgentMessages, 'sourceFor'>;
  api: ApiClient; signal: AbortSignal; checkAccount(): void;
}) {
  const parsed = command.parse(input);
  const { workerId, repoId, taskId, context, sourceId } = parsed;
  const { store, editor, workspaces, agents, signal } = deps;
  const target = conversationKey({ kind: 'code', repoId, workerId });
  const role = (key: string) => store.get<Role>('code-orchestration', key);
  const parent = role(target)?.parent;
  if (!parent || parent === target) throw Error('Select a delegated worker.');
  const turnId = store.get<string>('agent-current-turn', parent);
  const turn = turnId && store.command(turnId);
  const authorize = () => {
    signal.throwIfAborted();
    deps.checkAccount();
    if (!turn || turn.kind !== 'code' || turn.repoId !== repoId || conversationKey(turn) !== parent ||
        store.get('agent-current-turn', parent) !== turn.id || store.status(turn.id).terminated ||
        role(parent)?.mode !== 'orchestrator' || role(target)?.mode !== 'worker' || role(target)?.parent !== parent ||
        agents.sourceFor(turn) !== sourceId)
      throw Error('Only the active parent orchestrator in this repository can checkpoint this worker.');
  };

  authorize();
  if (pending.has(workerId)) throw Error('A checkpoint is already in progress for this worker.');
  pending.add(workerId);
  try {
    const matches = store.list<Worker>('workers').filter(w => w.workerId === workerId || w.conversationId === target);
    const worker = matches[0];
    if (matches.length !== 1 || !worker || worker.workerId !== workerId || worker.repoId !== repoId || worker.conversationId !== target ||
        worker.sessionCheckout || worker.externalDesktop || !worker.branch)
      throw Error('Select one registered delegated worktree in this repository.');

    // An identical retry must never checkpoint a later assignment, even after restore.
    const key = createHash('sha256').update(JSON.stringify(parsed)).digest('hex');
    const saved = store.get<Draft>('worker-checkpoints', key);
    const previous = saved && store.get<WorktreeOperation>('worktree-operations', saved.id);
    if (previous) {
      if (previous.workerId !== workerId || previous.repoId !== repoId || previous.action !== 'archive')
        throw Error('Checkpoint receipt does not match this worker.');
      return { taskId, commentId: saved.id, operation: previous, replay: true };
    }
    const lastRequestId = store.lastCommand(target);
    const last = lastRequestId && store.command(lastRequestId);
    if (!lastRequestId || !last || last.kind !== 'code' || last.senderKind !== 'agent' ||
        last.agentMessage?.sourceId !== sourceId || last.agentMessage.targetId !== agents.sourceFor(last) ||
        (last.expectedBranch && last.expectedBranch !== worker.branch) ||
        last.agentMessage.context?.taskId !== taskId)
      throw Error('The latest worker assignment must match the parent and task.');
    if (store.unfinished(target)) throw Error('Worker has active or queued work.');
    const draft = saved ?? { id: uuidv7(), lastRequestId, updatedAt: worker.updatedAt };
    const scope = JSON.stringify({ repoId, workerId });
    const idle = () => {
      authorize();
      const workspace = workspaces.editorWorkspace({ repoId, workerId });
      if (workspace.status !== 'idle' || editor.terminals.hasRunning(scope) || editor.shell.hasRunning(scope) ||
          store.lastCommand(target) !== draft.lastRequestId || workspace.branch !== worker.branch ||
          store.get<Worker>('workers', workerId)?.updatedAt !== draft.updatedAt)
        throw Error('Worker is busy or changed. Review its latest work before checkpointing.');
      return workspace.path;
    };
    const path = idle();
    const revision = async () => {
      const [branch, head] = await Promise.all([currentBranch(path), headSha(path)]);
      if (branch !== worker.branch || branch === 'HEAD' || !head || idle() !== path)
        throw Error('Worker checkout changed. Check its branch and retry with current context.');
      return head;
    };
    const head = await revision();
    const task = '/api/tasks/' + taskId;
    const request = async (url: string, body?: unknown) => {
      if (idle() !== path) throw Error('Worker checkout changed.');
      return deps.api.request(url, { signal, redirect: 'error',
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
        .catch(() => { throw Error('Task checkpoint could not be confirmed. Inspect the task and retry with identical input.'); });
    };
    const details = z.object({ id: z.literal(taskId), projectId: z.uuid().nullable(),
      status: z.enum(['pending', 'in_progress', 'deferred', 'blocked']), deletedAt: z.null().optional() });
    const project = last.agentMessage.context.projectId ?? null;
    const checkTask = async () => {
      const live = details.safeParse(await request(task));
      if (!live.success || live.data.projectId !== project)
        throw Error('Select the open task in the delegated project.');
    };
    await checkTask();

    const content = 'Worker checkpoint on ' + worker.branch + ' (' + head + ')\n\n' + context;
    const comment = z.object({ id: z.literal(draft.id), taskId: z.literal(taskId), content: z.literal(content),
      source: z.literal('claude'), userId: z.uuid() });
    // The task API uses the client UUID for idempotency, including a lost POST response.
    if (!saved) store.set('worker-checkpoints', key, draft);
    const run = turnId ? store.get<SavedProviderRun>('provider-runs', turnId) : undefined;
    const agentProvider = run && run.requestId === turnId ? run.provider : undefined;
    const posted = comment.safeParse(await request(task + '/comments', { id: draft.id, content, source: 'claude', agentProvider }));
    if (!posted.success) throw Error('Unexpected task comment receipt.');
    const read = comment.safeParse(await request(task + '/comments/' + draft.id));
    if (!read.success || read.data.userId !== posted.data.userId) throw Error('Could not verify the task comment.');
    await checkTask();
    if (await revision() !== head) throw Error('Worker HEAD changed during checkpoint.');
    idle();
    const operation = workspaces.requestLifecycle({ id: draft.id, action: 'archive', workerId, repoId, force: false });
    return { taskId, commentId: draft.id, operation };
  } finally {
    pending.delete(workerId);
  }
}
