import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openReplacementHelper, type ReplacementIntent } from '../replacementHelper.js';

process.once('message', async ({ directory, intent, rollback }: { directory: string; intent: ReplacementIntent; rollback: boolean }) => {
  const helper = await openReplacementHelper(directory, intent);
  const noop = async () => {};
  const crashBoundary = async () => {
    await writeFile(join(directory, 'effect.json'), JSON.stringify({ id: intent.id, rollback }), { mode: 0o600, flush: true });
    process.send?.({ effect: true });
    await new Promise<void>(() => {});
  };
  if (rollback) await helper.rollback({ detach: noop, restore: crashBoundary, startPrevious: noop, verifyPrevious: noop, resumePrevious: noop });
  else await helper.run({ drain: noop, detach: noop, replace: crashBoundary, start: noop, verify: noop, resume: noop });
});
