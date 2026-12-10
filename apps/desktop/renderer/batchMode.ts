import type { Workspace, Snapshot } from '../src/protocol';

export type BatchModeChoice = 'auto' | 'on' | 'off';

/** The owner's choice for the current batch. The computer holds it, tells the agent through its
 * standing instructions and clears it when the queue empties, so nothing is added to the chat. */
export async function requestBatchMode(workspace: Workspace, mode: BatchModeChoice,
  set: (mode: BatchModeChoice) => Promise<Snapshot>): Promise<Snapshot> {
  if (!workspace.writable || workspace.reviewRequestId)
    throw new Error('Reconnect and resolve the interrupted turn before changing batch mode.');
  if (!workspace.canBatch) throw new Error('Update Lucidity on your paired computer to change batch mode.');
  return set(mode);
}
