import { ConversationSourceSchema, ConversationSourceResultSchema, type ConversationSource, type WorkspaceCommand, type WorkspaceSnapshot } from '@lucidity/shared';
import { z } from 'zod';

export function parseConversationSources(value?: string): ConversationSource[] {
  try { return z.array(ConversationSourceSchema).min(1).max(8).parse(JSON.parse(value ?? '')); }
  catch { return []; }
}

/** Guard before and after the request so a late result cannot cross computer/account switches. */
export async function readConversationSource(input: { repoId: string; workerId?: string; source: ConversationSource },
  sameScope: () => boolean, send: (command: WorkspaceCommand) => Promise<WorkspaceSnapshot>) {
  if (!sameScope()) throw new Error('Reconnect the original account and computer to read these messages.');
  const result = await send({ action: 'overview-source', ...input });
  if (!sameScope()) throw new Error('The selected account or computer changed. Reopen the source from its overview.');
  if (!result.sourceResult) throw new Error('Update Lucidity on your computer to read original messages.');
  return ConversationSourceResultSchema.parse(result.sourceResult);
}
