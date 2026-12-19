import { createContext } from 'react';
import { TaskShareTargetSchema, type Task, type TaskShareTarget } from '@lucidity/shared';
import { useSheetStore } from '../stores/sheetStore';

// SwiftUI must decide synchronously whether to let the system open the URL.
// Use the same pattern there and in Android's Markdown renderer.
export const codeTaskLink = /^(?:https:\/\/lucidity\.build\/|lucidity(?:-dev)?:\/\/\/?|\/)task\/([^/?#]+)\/?(?:\?([^#]*))?(?:#.*)?$/i;
export const CodeTaskLinkContext = createContext<((url: string) => boolean) | null>(null);

function parseTarget(match: RegExpExecArray): TaskShareTarget | undefined {
  try {
    const comments = new URLSearchParams(match[2]).getAll('commentId');
    if (comments.length > 1 || (comments.length && !comments[0])) return;
    const parsed = TaskShareTargetSchema.safeParse({ taskId: match[1], commentId: comments[0] });
    if (parsed.success) return parsed.data;
  } catch {
    // React Native can throw on malformed percent escapes in a Markdown URL.
  }
}

export function createCodeTaskLinks(
  load: (id: string, signal: AbortSignal) => Promise<Task>,
  failed: (reason: 'invalid' | 'unavailable' | 'network') => void,
) {
  let pending: { target: TaskShareTarget; controller: AbortController; taskStack: Task[] } | undefined;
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
    if (!target) {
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
    void load(target.taskId, controller.signal).then(task => {
      if (!current()) return;
      if (task?.id?.toLowerCase() !== target.taskId.toLowerCase()) return failed('unavailable');
      useSheetStore.getState().openSheet(task, undefined, target.commentId);
    }, error => {
      if (current()) failed([403, 404, 410].includes(error?.status) ? 'unavailable' : 'network');
    }).finally(() => {
      if (pending?.controller === controller) pending = undefined;
    });
    return true;
  }

  return { open, cancel };
}
