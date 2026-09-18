import * as FileSystem from 'expo-file-system/legacy';
import { CreateJournalSegmentSchema } from '@lucidity/shared';
import type { z } from 'zod';

export type RecoveryCapture = z.input<typeof CreateJournalSegmentSchema>;
const root = (owner: string, scope: string) => {
  if (
    !FileSystem.documentDirectory ||
    !/^[a-f0-9-]{36}$/.test(owner) ||
    !/^[a-f0-9]{64}$/.test(scope)
  )
    throw new Error('Journal recovery destination is unavailable.');
  return `${FileSystem.documentDirectory}journal-recovery/${owner}/${scope}/`;
};
/** Durable recovery is device-local; a successful vault save removes this copy. */
export async function saveRecovery(owner: string, scope: string, capture: RecoveryCapture) {
  const valid = CreateJournalSegmentSchema.parse(capture);
  await FileSystem.makeDirectoryAsync(root(owner, scope), { intermediates: true });
  const path = `${root(owner, scope)}${valid.id}.json`,
    temporary = path + '.tmp';
  const content = JSON.stringify(valid);
  await FileSystem.writeAsStringAsync(temporary, content);
  await FileSystem.moveAsync({ from: temporary, to: path });
  if ((await FileSystem.readAsStringAsync(path)) !== content)
    throw new Error(
      'The capture could not be saved on this phone. Keep these words open and retry.'
    );
}
export async function recoveryCaptures(owner: string, scope: string): Promise<RecoveryCapture[]> {
  const info = await FileSystem.getInfoAsync(root(owner, scope));
  if (!info.exists) return [];
  const names = (await FileSystem.readDirectoryAsync(root(owner, scope))).filter(
    (name) => name.endsWith('.json') || name.endsWith('.json.tmp')
  );
  const captures = new Map<string, RecoveryCapture>();
  for (const name of names) {
    const capture = CreateJournalSegmentSchema.parse(
      JSON.parse(await FileSystem.readAsStringAsync(root(owner, scope) + name))
    );
    captures.set(capture.id, capture);
  }
  return [...captures.values()];
}
export async function removeRecovery(owner: string, scope: string, id: string) {
  for (const suffix of ['.json', '.json.tmp'])
    await FileSystem.deleteAsync(root(owner, scope) + id + suffix, { idempotent: true });
}
