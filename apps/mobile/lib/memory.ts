import { MemoryResultSchema, type MemoryCommand, type RecallCommand, type RecallResponse } from '@lucidity/shared';

export async function memoryRequest(command: MemoryCommand, sameScope: () => boolean,
  send: (request: RecallCommand) => Promise<RecallResponse>) {
  if (!sameScope()) throw new Error('Reconnect the original account and computer to manage memory.');
  const response = await send({ action: 'memory', command });
  if (!sameScope()) throw new Error('The account or computer changed. Reopen memory.');
  return MemoryResultSchema.parse(response);
}
