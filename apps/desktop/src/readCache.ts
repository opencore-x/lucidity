interface Entry<T> { value?: T; at: number; pending?: Promise<T> }

/** Bounded, session-only reads. Workspace keys include the account and computer. */
export class ReadCache<T> {
  private entries = new Map<string, Entry<T>>();
  constructor(private readonly limit = 20, private readonly maxBytes = Infinity,
    private readonly size: (value: T) => number = () => 0, private readonly now = Date.now) {}

  peek(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (entry) { this.entries.delete(key); this.entries.set(key, entry); }
    return entry?.value;
  }
  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, { value, at: this.now() });
    this.trim();
  }
  clear(): void { this.entries.clear(); }
  delete(key: string): void { this.entries.delete(key); }
  load(key: string, read: () => Promise<T>, maxAge = 0): Promise<T> {
    let entry = this.entries.get(key);
    if (entry?.pending) return entry.pending;
    if (entry?.value !== undefined && this.now() - entry.at < maxAge) return Promise.resolve(this.peek(key)!);
    if (!entry) { entry = { at: 0 }; this.entries.set(key, entry); }
    const current = entry;
    const pending = Promise.resolve().then(read).then(value => {
      if (this.entries.get(key) === current) this.set(key, value);
      return value;
    }).finally(() => { if (current.pending === pending) delete current.pending; });
    current.pending = pending;
    this.trim();
    return pending;
  }
  private trim(): void {
    let bytes = [...this.entries.values()].reduce((sum, entry) => sum + (entry.value === undefined ? 0 : this.size(entry.value)), 0);
    for (const [key, entry] of this.entries) {
      if (this.entries.size <= this.limit && bytes <= this.maxBytes) break;
      bytes -= entry.value === undefined ? 0 : this.size(entry.value);
      this.entries.delete(key);
    }
  }
}
