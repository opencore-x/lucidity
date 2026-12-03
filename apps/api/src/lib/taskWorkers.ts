import type { MiddlewareHandler } from 'hono';

const HOUR = 60 * 60 * 1000;
const listeners = new Set<() => void>();

/** Task writes wake this replica; hourly reconciliation recovers writes on a lost replica. */
export const wakeTaskWorkersAfterWrite: MiddlewareHandler = async (c, next) => {
  await next();
  if (c.res.status >= 200 && c.res.status < 300 &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) &&
    /^(?:\/webhooks\/automations|\/api\/(lucid\/followups|conversations|tasks|quick-capture|commands|proposals|requests|reminder-devices|smart-capture|projects|organizations))(\/|$)/.test(c.req.path)) {
    for (const wake of listeners) wake();
  }
};

/** Return the next known deadline as epoch milliseconds, or null when there is no work. */
export function startTaskWorker(options: {
  run: (signal: AbortSignal) => Promise<number | null>;
  onError: (error: unknown) => void;
}) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<void> | undefined;
  let requested = false;

  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(tick, delay);
    timer.unref();
  };
  const wake = () => {
    if (controller.signal.aborted) return;
    requested = true;
    if (!active) schedule(0);
  };
  const tick = () => {
    if (controller.signal.aborted || active) return;
    requested = false;
    let delay = HOUR;
    active = (async () => {
      const nextAt = await options.run(controller.signal);
      if (nextAt !== null) delay = Math.max(1000, Math.min(HOUR, nextAt - Date.now()));
    })().catch((error: unknown) => {
      delay = 15 * 60 * 1000;
      options.onError(error);
    }).finally(() => {
      active = undefined;
      if (!controller.signal.aborted) schedule(requested ? 0 : delay);
    });
  };
  listeners.add(wake);
  wake();
  return async () => {
    listeners.delete(wake);
    clearTimeout(timer);
    controller.abort();
    await active;
  };
}
