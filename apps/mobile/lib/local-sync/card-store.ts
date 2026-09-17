import {
  applyStudioCommand,
  CardStoreRecordSchema,
  type StudioSnapshot,
  type StudioOperation,
  type StudioCommand,
  type CardStyle,
  type StudioAcknowledgment,
  type CardStoreRecord,
} from '@lucidity/shared';
export type { CardStoreRecord } from '@lucidity/shared';
export interface DurableStorage {
  read(): Promise<unknown>;
  write(record: CardStoreRecord): Promise<void>;
}
export class SyncFailure extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}
const empty = (): CardStoreRecord => ({ version: 1, confirmed: null, operations: [], faces: {} });
type Pending = CardStoreRecord['operations'][number];
export type CardStoreView = {
  data: StudioSnapshot | undefined;
  hydrated: boolean;
  pending: number;
  failures: Pending[];
  storageError: string | null;
  offline: boolean;
  authRequired: boolean;
  faces: CardStoreRecord['faces'];
};

/** A single durable writer. The view overlays unacknowledged intent over confirmed data. */
export class CardStore {
  private record = empty();
  private staged: StudioOperation[] = [];
  private listeners = new Set<() => void>();
  private serial: Promise<unknown> = Promise.resolve();
  private load: Promise<void> | undefined;
  private sending: Promise<void> | undefined;
  private active = false;
  private hydrated = false;
  private storageError: string | null = null;
  private offline = false;
  private authRequired = false;
  readGeneration = 0;
  private view: CardStoreView = this.project();
  constructor(private storage: DurableStorage) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.view;
  setActive(active: boolean) {
    this.active = active;
  }
  private project(): CardStoreView {
    const committed = new Set(this.record.operations.map((op) => op.id));
    const operations = [
      ...this.record.operations,
      ...this.staged.filter((op) => !committed.has(op.id)),
    ];
    return {
      data: this.record.confirmed
        ? operations
            .filter((op) => !('failure' in op && op.failure))
            .reduce((data, op) => applyStudioCommand(data, op.command), this.record.confirmed)
        : undefined,
      hydrated: this.hydrated,
      pending: this.record.operations.filter((op) => !op.failure).length,
      failures: this.record.operations.filter((op) => op.failure),
      storageError: this.storageError,
      offline: this.offline,
      authRequired: this.authRequired,
      faces: this.record.faces,
    };
  }
  private publish() {
    this.view = this.project();
    this.listeners.forEach((listener) => listener());
  }
  hydrate() {
    return (this.load ??= (async () => {
      try {
        const value = await this.storage.read();
        if (value != null) this.record = CardStoreRecordSchema.parse(value);
        this.hydrated = true;
      } catch {
        this.storageError = 'Saved cards couldn’t be read. Try again before making changes.';
        this.load = undefined;
      }
      this.publish();
    })());
  }
  private transaction(update: (record: CardStoreRecord) => CardStoreRecord) {
    if (!this.hydrated)
      return Promise.reject(new Error('Saved changes must load before they can be updated.'));
    const task = this.serial.then(async () => {
      const next = update(this.record);
      await this.storage.write(next);
      this.record = next;
      this.storageError = null;
    });
    this.serial = task.catch(() => {});
    return task
      .catch((error: unknown) => {
        this.storageError =
          'Changes couldn’t be saved on this device. Check available storage and try again.';
        throw error;
      })
      .finally(() => this.publish());
  }
  async receive(snapshot: StudioSnapshot, generation = this.readGeneration) {
    if (!this.hydrated) return;
    await this.transaction((record) =>
      generation !== this.readGeneration || snapshot.revision < (record.confirmed?.revision ?? 0)
        ? record
        : { ...record, confirmed: snapshot }
    );
  }
  updateConfirmed(update: (data: StudioSnapshot) => StudioSnapshot) {
    return this.transaction((record) => {
      this.readGeneration++;
      return { ...record, confirmed: record.confirmed ? update(record.confirmed) : null };
    });
  }
  enqueue(operation: StudioOperation) {
    if (!this.active || !this.hydrated || !this.record.confirmed)
      return Promise.reject(new Error('Wait for your saved cards to load.'));
    if (this.record.operations.length + this.staged.length >= 2000)
      return Promise.reject(new Error('Reconnect to sync your saved changes before adding more.'));
    this.staged.push(operation);
    this.publish(); // The tap is visible before disk or network work starts.
    return this.transaction((record) => ({
      ...record,
      operations: [...record.operations, operation],
    })).finally(() => {
      this.staged = this.staged.filter((op) => op.id !== operation.id);
      this.publish();
    });
  }
  setFace(id: string, face: CardStyle, defaultStyle: CardStyle) {
    return this.transaction((record) => ({
      ...record,
      faces: { ...record.faces, [id]: { face, defaultStyle } },
    }));
  }
  retryFailures() {
    this.authRequired = false;
    return this.transaction((record) => ({
      ...record,
      operations: record.operations.map(({ failure: _failure, ...op }) => op),
    }));
  }
  discardFailure(id: string) {
    return this.transaction((record) => ({
      ...record,
      operations: record.operations.filter((op) => op.id !== id || !op.failure),
    }));
  }
  /** One sender per store, independent of screen mounts. Retry IDs never change. */
  flush(send: (op: StudioOperation) => Promise<StudioAcknowledgment>) {
    if (this.sending) return this.sending;
    this.sending = this.drain(send).finally(() => {
      this.sending = undefined;
    });
    return this.sending;
  }
  private async drain(send: (op: StudioOperation) => Promise<StudioAcknowledgment>) {
    while (this.active && this.hydrated) {
      // A rejected command does not hold unrelated cards hostage. Later commands on
      // its entity stay queued until retry/discard so their ordering is preserved.
      const blocked = new Set(
        this.record.operations.filter((op) => op.failure).map((op) => entity(op.command))
      );
      const op = this.record.operations.find(
        (op) => !op.failure && !blocked.has(entity(op.command))
      );
      if (!op) return;
      try {
        const ack = await send(op);
        if (ack.id !== op.id) throw new Error('Unexpected sync acknowledgment');
        await this.transaction((record) => {
          this.readGeneration++;
          const confirmed = record.confirmed;
          return {
            ...record,
            confirmed:
              !confirmed || ack.revision < confirmed.revision
                ? confirmed
                : {
                    ...applyStudioCommand(confirmed, op.command),
                    preferences: ack.preferences,
                    revision: ack.revision,
                  },
            operations: record.operations.filter((item) => item.id !== op.id),
          };
        });
        this.offline = false;
        this.authRequired = false;
        this.publish();
      } catch (error) {
        if (!this.active) return;
        if (error instanceof SyncFailure && error.status === 401) {
          this.authRequired = true;
          this.publish();
          return;
        }
        if (
          error instanceof SyncFailure &&
          error.status >= 400 &&
          error.status < 500 &&
          ![408, 409, 425, 429].includes(error.status)
        ) {
          await this.transaction((record) => ({
            ...record,
            operations: record.operations.map((item) =>
              item.id === op.id ? { ...item, failure: error.message } : item
            ),
          }));
          continue;
        }
        this.offline = true;
        this.publish();
        return;
      }
    }
  }
}
function entity(command: StudioCommand) {
  return command.type === 'preferences' ? 'preferences' : `habit:${command.habitId}:${command.day}`;
}
