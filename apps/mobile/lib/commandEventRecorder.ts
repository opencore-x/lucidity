import type { CommandEvent, UpdateCommandEvent } from '@lucidity/shared';

/** Logging stays off the interaction path, but a quick reply's PATCH must follow its POST. */
export function commandEventRecorder(request: (path: string, options: RequestInit) => Promise<unknown>) {
  const pending = new Map<string, Promise<unknown>>();
  const enqueue = (id: string, send: () => Promise<unknown>) => {
    const next = (pending.get(id) ?? Promise.resolve()).then(send).catch(() => {});
    pending.set(id, next);
    void next.then(() => { if (pending.get(id) === next) pending.delete(id); });
    return next;
  };
  return {
    record: (event: CommandEvent) => enqueue(event.id, () => request('/api/command-events', { method: 'POST', body: JSON.stringify(event) })),
    update: (id: string, change: UpdateCommandEvent) => enqueue(id, () => request(`/api/command-events/${id}`, { method: 'PATCH', body: JSON.stringify(change) })),
  };
}
