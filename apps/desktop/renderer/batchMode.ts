import type { Workspace, Snapshot } from '../src/protocol';

export const BATCH_ON = 'Queue-based batch mode is on for this conversation. Continue implementing my edits and defer full builds, broad regression checks, and local commits while more follow-up messages are queued. Use the computer-provided queue status. On the last queued message, finish the combined work, run relevant checks, fix failures, and make focused commits, staging only your changes and reviewing each staged diff. Do not wait for me to turn batch mode off or finish typing another message. Run targeted checks needed for risky changes throughout. Keep batching future queued edits while this mode is on. If queue status is unavailable, do not assume the queue is empty. Do not push or merge.';
export const BATCH_OFF = 'Batch mode is off. Finish the edits requested before this message, then run the relevant build and regression checks once for the combined changes. Fix failures and make focused commits for each coherent concern, staging only your changes and reviewing each staged diff. Report any blocked checks or uncommitted work. Resume normal validation and commit behavior after this batch. Do not push or merge.';

/** Use ordinary durable messages, so the agent actually receives the user's
 * workflow choice. Ending a batch always joins the queue after pending edits. */
export async function requestBatchMode(workspace: Workspace, enabled: boolean, actions: {
  send(text: string): Promise<Snapshot>;
  steer(text: string): Promise<Snapshot>;
}): Promise<Snapshot> {
  if (!workspace.writable || !workspace.canSend || workspace.queuePaused || workspace.reviewRequestId)
    throw new Error('Reconnect and resolve the interrupted turn before changing batch mode.');
  if (enabled && !workspace.queueStatusAvailable)
    throw new Error('Update Lucidity on your paired computer to batch edits using the queue status.');
  if (enabled && workspace.hasActiveTurn) {
    if (!workspace.canSteerQueued) throw new Error('This computer cannot change batch mode during a running turn. Wait for it to finish.');
    return actions.steer(BATCH_ON);
  }
  if (enabled && workspace.queue.length) throw new Error('Wait for the next queued turn to start before enabling batch mode.');
  return actions.send(enabled ? BATCH_ON : BATCH_OFF);
}
