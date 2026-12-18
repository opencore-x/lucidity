import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { uuidv7 } from 'uuidv7';
import { encodeSession, type ProviderInspection } from '@lucidity/runtime';
import type { HarnessRequest, RunReview, WorkspaceCommand } from '@lucidity/shared';
import type { RuntimeStore } from '../runtimeStore.js';
import type { SavedProviderRun } from '../providerRecovery.js';

const exec = promisify(execFile);
type CodeRequest = Extract<HarnessRequest, { kind: 'code' }>;
export function reviewSource(store: RuntimeStore, command: WorkspaceCommand): CodeRequest {
  const request = command.requestId && store.command(command.requestId);
  if (!request || request.kind !== 'code' || request.repoId !== command.repoId ||
      request.workerId !== command.workerId || (request.mode === 'in-place') !== !!command.checkout)
    throw new Error('This interrupted turn does not belong to the selected workspace.');
  const terminal = store.read(request.id).frames.at(-1);
  if (terminal?.code !== 'interrupted_unknown') throw new Error('Only a settled uncertain turn needs this recovery review.');
  return request;
}

export async function inspectRun(store: RuntimeStore, command: WorkspaceCommand, fallbackPath?: string): Promise<RunReview> {
  const request = reviewSource(store, command);
  const saved = store.get<SavedProviderRun>('provider-runs', request.id);
  const workspace = saved?.cwd ?? fallbackPath;
  const frames = store.read(request.id).frames;
  const reconciliation = store.get<ProviderInspection>('reconciliation', request.id);
  const tools = frames.filter((f) => f.type === 'tool_call').slice(-100).map((f) => ({ name: String(f.name), phase: String(f.phase),
    ...(typeof f.itemId === 'string' ? { itemId: f.itemId } : {}), ...(typeof f.outcome === 'string' ? { outcome: f.outcome } : {}) }));
  const pendingTools = new Map<string, string>();
  for (const tool of tools) {
    const id = tool.itemId ?? tool.name;
    if (tool.phase === 'start') pendingTools.set(id, tool.name); else pendingTools.delete(id);
  }
  let branch: string | undefined, changes = '', diff = '', inspectionError: string | undefined;
  if (!workspace || !existsSync(workspace)) inspectionError = 'The original workspace is unavailable. Restore its files before continuing.';
  else {
    const git = async (args: string[]) => (await exec('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
      cwd: workspace, timeout: 5_000, maxBuffer: 128 * 1024,
    })).stdout.trim();
    try {
      [branch, changes, diff] = await Promise.all([
        git(['branch', '--show-current']), git(['status', '--porcelain=v1', '--untracked-files=all']),
        git(['diff', '--no-ext-diff', '--no-textconv', 'HEAD', '--']),
      ]);
    } catch { inspectionError = 'Git inspection was unavailable or exceeded its display limit. Inspect this checkout on the computer before continuing.'; }
  }
  const prior = store.get<RunReview>('run-reviews', request.id);
  const review: RunReview = {
    requestId: request.id, reviewId: prior?.continuedAt ? prior.reviewId : uuidv7(), inspectedAt: new Date().toISOString(),
    prompt: request.prompt, workspace, branch, changes, diff, inspectionError,
    progress: frames.filter((f) => f.type === 'delta').map((f) => String(f.text ?? '')).join('').slice(-32_000),
    answer: reconciliation?.status === 'completed' ? reconciliation.result.text : saved?.result?.text,
    evidence: reconciliation?.status === 'completed' ? 'The provider completed this turn. Its saved answer was recovered after the original uncertain outcome.' :
      reconciliation?.reason ?? 'No saved provider completion receipt establishes the outcome.',
    tools, unresolved: [
      ...[...pendingTools.values()].map((name) => `${name}: no completion receipt.`),
      ...(frames.some((f) => f.type === 'approval_request' && !frames.some((r) => r.type === 'approval_resolved' && r.id === f.id)) ? ['An approval expired with this turn. It cannot be reused.'] : []),
      'These changes show the current checkout. They may include earlier work or later manual edits. A clean checkout does not establish whether an external action happened.',
    ],
    continuationId: prior?.continuationId ?? uuidv7(), continuedAt: prior?.continuedAt, instruction: prior?.instruction,
  };
  store.set('run-reviews', request.id, review);
  return review;
}

export function continuationRequest(store: RuntimeStore, command: WorkspaceCommand): CodeRequest {
  const source = reviewSource(store, command);
  const review = store.get<RunReview>('run-reviews', source.id);
  if (!review || command.reviewId !== review.reviewId) throw new Error('Refresh the interrupted run review before continuing.');
  if (!command.instruction || command.instruction.trim() === source.prompt.trim() || command.instruction.trim().startsWith('/'))
    throw new Error('Write a new continuation instruction describing what to check or do next.');
  if (review.continuedAt && review.instruction !== command.instruction) throw new Error('A continuation was already accepted. Open it in the conversation.');
  if (!review.workspace || !existsSync(review.workspace)) throw new Error('The original workspace is unavailable. Restore its files before continuing.');
  const saved = store.get<SavedProviderRun>('provider-runs', source.id);
  const resume = saved?.sessionId ? encodeSession({ provider: saved.provider, accountId: saved.accountId, id: saved.sessionId, model: saved.model, effort: saved.effort }) : source.resume;
  return {
    id: review.continuationId, kind: 'code', senderKind: 'human', stream: true, queue: true,
    repoId: source.repoId, workerId: source.workerId, mode: source.mode,
    resume, provider: saved?.provider ?? source.provider,
    prompt: command.instruction, recoveryOf: source.id, recoveryReviewId: review.reviewId,
  };
}
