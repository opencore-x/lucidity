import type { ComputerDraftState } from './computerDraftStorage';
import type { OutboxEdit } from './outbox';
import type { OutboxState } from './outboxStorage';

export function queuedCodeEditKey(computerId: string | undefined, draftKey: string): string {
  return JSON.stringify(['queued-code-edit', computerId, draftKey]);
}

/** The durable outbox recovery stays available until the draft file owns a copy. */
export async function transferQueuedCodeEdit(edit: OutboxEdit, outbox: OutboxState,
  drafts: ComputerDraftState, current: () => boolean): Promise<boolean> {
  const { account } = outbox;
  if (!account || !current()) return false;
  const staged = await drafts.stageOutboxEdit(account, queuedCodeEditKey(edit.computerId, edit.editDraftKey), edit.id, {
    text: edit.text,
    codeReply: edit.codeReply,
    images: edit.images?.map(image => ({ ...image, imageUpload: undefined })),
  });
  if (!staged || !current()) return false;
  await outbox.finishEdit(edit);
  return true;
}
