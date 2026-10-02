/** Single-consumer queue used by the two bidirectional provider transports. */
export class AsyncQueue<T> implements AsyncIterable<T> {
  private items: T[] = [];
  private wake?: () => void;
  private ended = false;
  private error?: Error;

  push(item: T): void {
    if (this.ended) throw new Error('The active turn has ended.');
    this.items.push(item);
    this.wake?.();
  }
  end(error?: Error): void {
    this.ended = true;
    this.error = error;
    this.wake?.();
  }
  discardPending(): void {
    this.items = [];
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    for (;;) {
      if (this.items.length) {
        yield this.items.shift()!;
      } else if (this.ended) {
        if (this.error) throw this.error;
        return;
      } else {
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
        this.wake = undefined;
      }
    }
  }
}
