import type { RuntimeStore } from '../runtimeStore.js';

type Sweep = { sweep(): Promise<{ abandoned: number; caches: number }> };

export function attachmentInUse(runtime: Pick<RuntimeStore, 'attachmentBindings' | 'status'>, id: string): boolean {
  return runtime.attachmentBindings().some(binding =>
    binding.ids.includes(id) && !runtime.status(binding.requestId).terminated);
}

/** Local housekeeping, independent of scheduled AI jobs. Never overlap sweeps. */
export function startAttachmentCleanup(options: {
  attachments: Sweep;
  videos: Sweep;
  log?: (message: string) => void;
}) {
  const log = options.log ?? ((message: string) => console.error(message));
  let running: Promise<void> | undefined;
  const run = () => running ?? (running = (async () => {
    for (const [store, target] of [['attachments', options.attachments], ['videos', options.videos]] as const) {
      try {
        const removed = await target.sweep();
        log(`[attachment-cleanup] ${JSON.stringify({ store, status: 'completed', ...removed })}`);
      } catch (error) {
        // Keep filenames, paths and file contents out of diagnostic logs.
        const code = (error as NodeJS.ErrnoException)?.code;
        log(`[attachment-cleanup] ${JSON.stringify({ store, status: 'failed',
          code: typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? code : 'UNKNOWN' })}`);
      }
    }
  })().finally(() => { running = undefined; }));
  const timer = setInterval(() => { void run(); }, 6 * 60 * 60_000);
  timer.unref?.();
  void run();
  return {
    stop: () => {
      clearInterval(timer);
      return running ?? Promise.resolve();
    },
  };
}
