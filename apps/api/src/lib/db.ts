import { AsyncLocalStorage } from 'node:async_hooks';
import WebSocket from 'ws';
import { createDb, createTransactionDb } from '@lucidity/db';

type Database = ReturnType<typeof createDb>;
const primary = createDb(process.env.DATABASE_URL!);
const transactions = new AsyncLocalStorage<Database>();
const commitActions = new AsyncLocalStorage<Array<() => void>>();
let transactionDatabase: Database | undefined;

// Existing domain helpers resolve the request's transaction at query creation.
// Outside a transaction they keep the existing HTTP database connection.
export const db = new Proxy(primary, {
  get(_target, key) {
    const current = transactions.getStore() ?? primary;
    const value = Reflect.get(current, key, current);
    return typeof value === 'function' ? value.bind(current) : value;
  },
});

export function inDatabaseTransaction(): boolean {
  return transactions.getStore() !== undefined;
}

export function afterDatabaseCommit(action: () => void): void {
  const pending = commitActions.getStore();
  if (!pending) throw new Error('Delivery must follow a database transaction');
  pending.push(action);
}

export async function withDatabaseTransaction<T>(run: () => Promise<T>): Promise<T> {
  if (inDatabaseTransaction()) return run();
  transactionDatabase ??= createTransactionDb(process.env.DATABASE_URL!, WebSocket);
  const pending: Array<() => void> = [];
  const result = await transactionDatabase.transaction(transaction =>
    transactions.run(transaction as unknown as Database, () => commitActions.run(pending, run)),
  );
  for (const publish of pending) publish();
  return result;
}
