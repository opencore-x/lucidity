import { ShellCommandSchema, ShellReceiptSchema, WorkspaceIOCommandSchema, type ShellCommand, type WorkspaceIOOperation } from '@lucidity/shared';

export function shellDraftCommand(text: string): string | undefined {
  const draft = text.trimStart();
  return draft.startsWith('!') ? draft.slice(1).trim() : undefined;
}

export type ShellTarget = { repoId: string; workerId?: string; revision: string };
type ShellIO = (operation: WorkspaceIOOperation) => Promise<unknown>;
export type ShellAttempt = { id: string; command: string; expectedRevision: string };

export function shellWorkspaceIO(target: ShellTarget, operation: WorkspaceIOOperation) {
  const { repoId, workerId } = target;
  return WorkspaceIOCommandSchema.parse({ repoId, ...(workerId ? { workerId } : { checkout: true }), operation });
}

export async function shellReceipt(io: ShellIO, attempt: ShellAttempt) {
  const receipt = ShellReceiptSchema.parse(await io({ action: 'shellReceipt', ...attempt }));
  if (receipt.id !== attempt.id || receipt.revision !== attempt.expectedRevision ||
      receipt.state === 'conflict' || receipt.state === 'unavailable') {
    throw new Error('Your computer could not verify the command in this conversation.');
  }
  return receipt.state === 'recorded' ? verifyCommand(receipt.command, attempt) : undefined;
}

function verifyCommand(result: unknown, attempt: ShellAttempt) {
  const record = ShellCommandSchema.parse(result);
  if (record.id !== attempt.id || record.command !== attempt.command)
    throw new Error('Your computer returned a different shell command.');
  return record;
}

/** The caller clears the draft immediately before dispatch. Recovery only reads the original ID. */
export async function runShellCommand(io: ShellIO, attempt: ShellAttempt, dispatch: () => void): Promise<ShellCommand | undefined> {
  const saved = await shellReceipt(io, attempt);
  if (saved) throw new Error('This command ID is already in use. Your draft is kept.');
  dispatch();
  try {
    return verifyCommand(await io({ action: 'shellStart', ...attempt }), attempt);
  } catch {
    return shellReceipt(io, attempt).catch(() => undefined);
  }
}

export function shellStatus(record: ShellCommand): string {
  if (record.state === 'running') return 'Running';
  if (record.state === 'stopping') return 'Stopping…';
  if (record.state === 'interrupted') return 'Interrupted';
  if (record.state === 'cancelled') return 'Stopped';
  if (record.exitCode != null) return `Exit ${record.exitCode}`;
  return record.state === 'failed' ? 'Failed' : 'Finished';
}
