type Service = { prepareHandover(id: string): Promise<void>; cancelHandover(id: string): Promise<void> };
type Shutdown = { id: string; prepared: Promise<void>; ready: boolean; failed: boolean };

/** Reserve shutdown before draining so a concurrent cancellation cannot resume
 * admission between proof of exit and stopping the supervisor. The transport
 * commits only after attempting its authenticated acknowledgement. */
export function createHandoverShutdown(service: Service, stop: () => Promise<void>, onError: () => void) {
  let requested: Shutdown | undefined;
  let stopping: Promise<void> | undefined;
  return {
    prepareHandover: (id: string) => service.prepareHandover(id),
    cancelHandover(id: string): Promise<void> {
      if (requested && !requested.failed) return Promise.reject(Error('Supervisor shutdown owns handover'));
      const failed = requested;
      return service.cancelHandover(id).then(() => {
        if (requested === failed && failed?.failed && failed.id === id) requested = undefined;
      });
    },
    prepareShutdown(id: string): Promise<void> {
      if (requested) {
        if (requested.id !== id) return Promise.reject(Error('Another shutdown owns the supervisor'));
        return requested.prepared;
      }
      const operation: Shutdown = { id, prepared: Promise.resolve(), ready: false, failed: false };
      requested = operation;
      operation.prepared = Promise.resolve().then(() => service.prepareHandover(id)).then(() => {
        operation.ready = true;
      }, error => { operation.failed = true; throw error; });
      return operation.prepared;
    },
    commitShutdown(id: string): void {
      if (!requested || requested.id !== id || !requested.ready || requested.failed)
        throw Error('Supervisor shutdown is not prepared');
      stopping ??= Promise.resolve().then(stop).catch(onError);
    },
  };
}
