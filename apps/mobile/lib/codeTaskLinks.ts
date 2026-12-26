import { createContext } from 'react';
import { TASK_IDENTIFIER_PATTERN, TaskShareTargetSchema, type Task, type TaskShareTarget } from '@lucidity/shared';
import { useSheetStore } from '../stores/sheetStore';

// SwiftUI must decide synchronously whether to let the system open the URL.
// Use the same pattern there and in Android's Markdown renderer.
export const codeTaskLink = /^(?:https:\/\/lucidity\.build\/|lucidity(?:-dev)?:\/\/\/?|\/)task\/([^/?#]+)\/?(?:\?([^#]*))?(?:#.*)?$/i;
export const CodeTaskLinkContext = createContext<((url: string) => boolean) | null>(null);

// A transcript's task identifier (`/task/LUCI-638`) is resolved on tap, never guessed.
type CodeTaskTarget = TaskShareTarget & { identifier?: string };

function parseTarget(match: RegExpExecArray): CodeTaskTarget | undefined {
  if (TASK_IDENTIFIER_PATTERN.test(match[1]!)) return match[2] === undefined ? { taskId: match[1]!, identifier: match[1] } : undefined;
  try {
    const comments = new URLSearchParams(match[2]).getAll('commentId');
    if (comments.length > 1 || (comments.length && !comments[0])) return;
    const parsed = TaskShareTargetSchema.safeParse({ taskId: match[1], commentId: comments[0] });
    if (parsed.success) return parsed.data;
  } catch {
    // React Native can throw on malformed percent escapes in a Markdown URL.
  }
}

export type CodeTaskLinkFailure = 'invalid' | 'unavailable' | 'ambiguous' | 'network';

export function createCodeTaskLinks(
  load: (id: string, signal: AbortSignal) => Promise<Task>,
  failed: (reason: CodeTaskLinkFailure) => void,
  resolve?: (identifier: string, signal: AbortSignal) => Promise<Task>,
) {
  let pending: { target: CodeTaskTarget; controller: AbortController; taskStack: Task[] } | undefined;
  function cancel() {
    pending?.controller.abort();
    pending = undefined;
  }

  function open(url: string) {
    const match = codeTaskLink.exec(url);
    if (!match) return false;
    const { taskStack } = useSheetStore.getState();
    if (taskStack.length) return true; // Includes the native dismissal animation.
    const target = parseTarget(match);
    if (!target || (target.identifier && !resolve)) {
      cancel();
      failed('invalid');
      return true;
    }
    if (pending?.taskStack === taskStack &&
        pending.target.taskId === target.taskId && pending.target.commentId === target.commentId) return true;
    cancel();
    const controller = new AbortController();
    pending = { target, controller, taskStack };
    // A different sheet may have opened and closed again during the access check.
    const current = () => !controller.signal.aborted && useSheetStore.getState().taskStack === taskStack;
    const request = target.identifier ? resolve!(target.identifier, controller.signal) : load(target.taskId, controller.signal);
    void request.then(task => {
      if (!current()) return;
      if (!task?.id || (!target.identifier && task.id.toLowerCase() !== target.taskId.toLowerCase())) return failed('unavailable');
      useSheetStore.getState().openSheet(task, undefined, target.commentId);
    }, error => {
      if (current()) failed(error?.status === 409 ? 'ambiguous' : [403, 404, 410].includes(error?.status) ? 'unavailable' : 'network');
    }).finally(() => {
      if (pending?.controller === controller) pending = undefined;
    });
    return true;
  }

  return { open, cancel };
}

/**
 * Resolves an identifier with the existing account route. The answer must be for the identifier
 * that was tapped; a task that moved still answers to its old one.
 */
export function taskIdentifierResolver(get: (path: string, signal: AbortSignal) => Promise<unknown>) {
  return async (identifier: string, signal: AbortSignal) => {
    const result = await get(`/api/tasks/by-identifier/${encodeURIComponent(identifier)}`, signal) as
      { task?: Task; matchedOn?: unknown } | undefined;
    if (result?.matchedOn !== identifier || typeof result.task?.id !== 'string') throw Object.assign(Error('Task not found'), { status: 404 });
    return result.task;
  };
}
