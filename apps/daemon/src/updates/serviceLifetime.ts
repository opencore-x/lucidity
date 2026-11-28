type Control = { close(): Promise<void> };
type Resources = {
  publishControl(): Promise<Control>;
  stopPolling(): void;
  stopConnection(): void;
  stopService(): Promise<void>;
  closeJournal(): void;
};

/** Own discovery and service shutdown as one lifetime. Publication is explicitly
 * opted into by a trusted installer/helper integration, never by ordinary startup.
 * Journal ownership is released only after service.stop proves child shutdown. */
export function createUpdateServiceLifetime(resources: Resources) {
  let stopped = false;
  let opening: Promise<Control> | undefined;
  let enabled: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  return {
    enableHandoverControl(): Promise<void> {
      if (stopped) return Promise.reject(Error('Update service is stopping'));
      if (enabled) return enabled;
      opening = Promise.resolve().then(() => resources.publishControl());
      enabled = opening.then(() => {
        if (stopped) throw Error('Update service stopped during control publication');
      }, error => {
        // A failed permission/publication check may be retried explicitly. Never
        // retry or reopen automatically after shutdown has claimed the lifetime.
        if (!stopped) { opening = undefined; enabled = undefined; }
        throw error;
      });
      return enabled;
    },
    stop(): Promise<void> {
      if (stopping) return stopping;
      stopped = true;
      // Publish the shared stop promise before invoking any external callbacks.
      stopping = Promise.resolve().then(async () => {
        try { resources.stopPolling(); }
        finally {
          try {
            // The publication function cleans up its own failed startup. If it
            // succeeds after stop was requested, close that late endpoint too.
            const control = await opening?.catch(() => undefined);
            await control?.close();
          } finally {
            try { resources.stopConnection(); }
            finally {
              await resources.stopService();
              resources.closeJournal();
            }
          }
        }
      });
      return stopping;
    },
  };
}
