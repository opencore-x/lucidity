import type {
  AbstractPowerSyncDatabase,
  PowerSyncBackendConnector,
  PowerSyncCredentials,
} from '@powersync/common';
import {
  TaskSyncAckSchema,
  TaskSyncCommandSchema,
  taskSyncRequest,
} from '@lucidity/shared';
import { withRequestTimeout } from '../request-timeout';

type Options = {
  /** Both callbacks must be bound to the account session that opened this database. */
  fetch: (path: string, request: RequestInit) => Promise<Response>;
  credentials: () => Promise<PowerSyncCredentials | null>;
  assertActive: () => void;
  signal: AbortSignal;
};

const permanent = new Set([400, 403, 404, 409, 410, 422]);

export function taskConnector(options: Options): PowerSyncBackendConnector {
  return {
    async fetchCredentials() {
      options.assertActive();
      const credentials = await options.credentials();
      options.assertActive();
      return credentials;
    },
    async uploadData(database: AbstractPowerSyncDatabase) {
      options.assertActive();
      const transaction = await database.getNextCrudTransaction();
      if (!transaction) return;
      // A domain command can eventually project onto several rows. Repeated metadata
      // within that local transaction still represents one server operation.
      const sent = new Set<string>();
      for (const change of transaction.crud) {
        options.assertActive();
        if (change.table !== 'tasks' || !change.metadata)
          throw new Error(
            'Unsupported pending task change. Update the app to synchronize.',
          );
        const command = TaskSyncCommandSchema.parse(
          JSON.parse(change.metadata),
        );
        if (sent.has(command.operationId)) continue;
        const { path, ...request } = taskSyncRequest(command);
        const response = await withRequestTimeout(
          options.signal,
          async (signal) => {
            const result = await options.fetch(path, { ...request, signal });
            const body: unknown = await result.json().catch(() => null);
            return { ok: result.ok, status: result.status, body };
          },
          30_000,
        );
        options.assertActive();
        if (!response.ok) {
          if (!permanent.has(response.status))
            throw new Error(`Task sync paused (${response.status}).`);
          const body = response.body as {
            error?: unknown;
          } | null;
          options.assertActive();
          const reason =
            typeof body?.error === 'string'
              ? body.error
              : `Task upload rejected (${response.status}).`;
          // Commit recovery before acknowledgment. Disk failure leaves the SDK queue intact.
          await database.execute(
            `INSERT OR REPLACE INTO task_sync_recoveries(id, command, reason, status, created_at)
            VALUES (?, ?, ?, ?, ?)`,
            [
              command.operationId,
              JSON.stringify(command),
              reason,
              response.status,
              new Date().toISOString(),
            ],
          );
        } else {
          const ack = TaskSyncAckSchema.parse(response.body);
          if (ack.operationId !== command.operationId)
            throw new Error('The server acknowledged another task upload.');
        }
        options.assertActive();
        sent.add(command.operationId);
      }
      options.assertActive();
      await transaction.complete();
    },
  };
}
