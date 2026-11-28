type Upload<T> = {
  item: T;
  createdAt: number;
  cancelled: boolean;
  state: 'waiting' | 'uploading' | 'ready' | 'failed';
  status: string;
  promise: Promise<void>;
};

/** A draft owns its uploads. Send joins the same work; removed items cannot become ready. */
export class DraftUploads<T> {
  private entries = new Map<string, Upload<T>>();
  private tail: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(
    private key: (item: T) => string,
    private transfer: (
      item: T,
      assertActive: () => void,
      progress: (text: string) => void
    ) => Promise<void>,
    private changed: (status: string) => void,
    private now: () => number = Date.now
  ) {}

  select(items: T[]) {
    const keys = new Set(items.map(this.key));
    for (const [key, entry] of this.entries) {
      if (!keys.has(key)) {
        entry.cancelled = true;
        this.entries.delete(key);
      }
    }
    for (const item of items) this.ensure(item, false);
    this.publish();
  }

  async wait(items: T[]) {
    await Promise.all(items.map((item) => this.ensure(item, true).promise));
    for (const item of items) {
      const entry = this.entries.get(this.key(item));
      if (this.disposed || !entry || entry.cancelled || entry.state !== 'ready')
        throw new Error('The attachments changed. Review your draft and send again.');
    }
  }

  cancel() {
    for (const entry of this.entries.values()) {
      if (entry.state !== 'ready') {
        entry.cancelled = true;
        entry.state = 'failed';
        entry.status = 'Upload paused. Tap Send to resume.';
      }
    }
    this.publish();
  }

  dispose() {
    this.disposed = true;
    this.cancel();
    this.entries.clear();
  }

  private ensure(item: T, retry: boolean): Upload<T> {
    const key = this.key(item);
    const previous = this.entries.get(key);
    if (previous && !(retry && (previous.state === 'failed' || (previous.state === 'ready' && this.now() - previous.createdAt >= 60 * 60_000)))) return previous;
    if (this.disposed) throw new Error('The draft changed. Send from the current draft.');
    const entry: Upload<T> = {
      item,
      createdAt: this.now(),
      cancelled: false,
      state: 'waiting',
      status: 'Waiting to upload…',
      promise: Promise.resolve(),
    };
    this.entries.set(key, entry);
    const assertActive = () => {
      if (this.disposed || entry.cancelled || this.entries.get(key) !== entry)
        throw new Error('Upload cancelled. Your attachments remain in the draft.');
    };
    entry.promise = this.tail
      .then(async () => {
        assertActive();
        entry.state = 'uploading';
        this.publish();
        await this.transfer(item, assertActive, (text) => {
          assertActive();
          entry.status = text;
          this.publish();
        });
        assertActive();
        entry.state = 'ready';
      })
      .catch((error) => {
        entry.state = 'failed';
        entry.status = entry.cancelled
          ? 'Upload paused. Tap Send to resume.'
          : 'Upload interrupted. Tap Send to retry.';
        throw error;
      })
      .finally(() => this.publish());
    // An unsent draft can fail without an unhandled rejection. Send still observes the failure.
    this.tail = entry.promise.catch(() => {});
    return entry;
  }

  private publish() {
    if (this.disposed) return;
    const entries = [...this.entries.values()];
    this.changed(
      (
        entries.find((entry) => entry.state === 'uploading' && !entry.cancelled) ??
        entries.find((entry) => entry.state === 'waiting') ??
        entries.find((entry) => entry.state === 'failed')
      )?.status ?? ''
    );
  }
}
