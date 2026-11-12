import type { Workspace, Snapshot } from '../src/protocol';

export const BATCH_ON = 'Batch mode is on for this conversation. Continue implementing my edits, but defer full builds, broad regression checks, and local commits until I switch batch mode off. Run targeted checks needed to safely handle risky changes or diagnose failures. Preserve unfinished work. This overrides the default instruction to commit after each change. Do not begin validation merely because a turn or the current queue finishes.';
export const BATCH_OFF = 'Batch mode is off. Finish the edits requested before this message, then run the relevant build and regression checks once for the combined changes. Fix failures and make focused commits for each coherent concern, staging only your changes and reviewing each staged diff. Report any blocked checks or uncommitted work. Resume normal validation and commit behavior after this batch. Do not push or merge.';

/** Use ordinary durable messages, so the agent actually receives the user's
 * workflow choice. Ending a batch always joins the queue after pending edits. */
export async function requestBatchMode(workspace: Workspace, enabled: boolean, actions: {
  send(text: string): Promise<Snapshot>;
  steer(text: string): Promise<Snapshot>;
}): Promise<Snapshot> {
  if (!workspace.writable || !workspace.canSend || workspace.queuePaused || workspace.reviewRequestId)
    throw new Error('Reconnect and resolve the interrupted turn before changing batch mode.');
  if (enabled && workspace.hasActiveTurn) {
    if (!workspace.canSteerQueued) throw new Error('This computer cannot change batch mode during a running turn. Wait for it to finish.');
    return actions.steer(BATCH_ON);
  }
  if (enabled && workspace.queue.length) throw new Error('Wait for the next queued turn to start before enabling batch mode.');
  return actions.send(enabled ? BATCH_ON : BATCH_OFF);
}
