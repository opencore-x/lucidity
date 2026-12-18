import { z } from 'zod';
import { ComputerFeaturesSchema, DaemonVersionSchema, DOCTOR_SHELL_FEATURES } from '@lucidity/shared';

// Local inherited IPC only. Do not expose this contract as a remote command API.
export const ControlCommandSchema = z.object({
  protocol: z.literal(1), token: z.string().uuid(), id: z.string().uuid(),
  command: z.enum(['quiesce', 'resume', 'shutdown']),
}).strict();
export const ControlReplySchema = z.object({
  protocol: z.literal(1), token: z.string().uuid(), version: DaemonVersionSchema,
  id: z.string().uuid().optional(),
  event: z.enum(['ready', 'quiescent', 'resumed', 'error']),
  message: z.string().max(500).optional(),
  computerId: z.string().max(128).optional(), features: ComputerFeaturesSchema.optional(),
}).strict();
export type ControlReply = z.infer<typeof ControlReplySchema>;

/**
 * Install before starting any work source. The caller starts with admission closed.
 * announceReady is called only after this process authenticates to the relay.
 * pause must synchronously stop new/queued starts, then await all active mutating work.
 */
export function attachUpdateControl(options: {
  version: string;
  capabilities?: () => { computerId: string; features: string[] } | undefined;
  pause: () => Promise<void>;
  resume: () => void;
  shutdown: () => Promise<void>;
  fatal?: (error: unknown) => void;
}): { announceReady: () => void; dispose: () => void } {
  const token = z.string().uuid().parse(process.env['LUCIDITY_SUPERVISOR_TOKEN']);
  const version = DaemonVersionSchema.parse(options.version);
  if (!process.send || !process.connected) throw new Error('Managed daemon requires inherited supervisor IPC');
  let generation = 0;
  let state: 'starting' | 'paused' | 'draining' | 'running' | 'stopping' = 'starting';
  let announced = false;
  let stopping: Promise<void> | undefined;
  const shutdown = () => stopping ??= Promise.resolve().then(options.shutdown);
  const fatal = options.fatal ?? ((error: unknown) => { console.error('[update-control]', error); process.exit(1); });
  const readyCapabilities = () => {
    if (process.env['LUCIDITY_SUPERVISOR_CAPABILITIES'] !== '1') return;
    const live = options.capabilities?.();
    if (!live) return;
    const features = ComputerFeaturesSchema.parse(live.features);
    // LUCI-622: older supervisors reject the entire reply above 64 names.
    // Their only capability check is Doctor. Report exactly the evidence it uses.
    if (process.env['LUCIDITY_SUPERVISOR_EXPANDED_FEATURES'] !== '1' && features.length > 64)
      return { computerId: live.computerId, features: DOCTOR_SHELL_FEATURES.filter(name => features.includes(name)) };
    return { computerId: live.computerId, features };
  };
  const send = (event: ControlReply['event'], id?: string, message?: string) => {
    if (process.connected) process.send!({ protocol: 1, token, version, event,
      ...(event === 'ready' ? readyCapabilities() : {}), ...(id ? { id } : {}), ...(message ? { message } : {}) },
      (error: Error | null) => { if (error && process.connected) fatal(error); });
  };
  const handle = async (raw: unknown) => {
    const parsed = ControlCommandSchema.safeParse(raw);
    if (!parsed.success || parsed.data.token !== token) return;
    const { command, id } = parsed.data;
    if (state === 'stopping') return;
    try {
      if (command === 'quiesce') {
        const request = ++generation;
        state = 'draining';
        await options.pause();
        if (generation !== request) return; // A timed-out drain was cancelled by resume.
        state = 'paused';
        send('quiescent', id);
      } else if (command === 'resume') {
        if (!announced) throw new Error('Daemon has not established relay readiness');
        ++generation;
        options.resume();
        state = 'running';
        send('resumed', id);
      } else {
        if (state === 'running' || state === 'draining') throw new Error('Cannot stop before work has drained');
        ++generation;
        state = 'stopping';
        await shutdown();
        // shutdown must finish closing stores/providers before resolving.
        process.exit(0);
      }
    } catch (error) {
      send('error', id, error instanceof Error ? error.message.slice(0, 500) : 'Process control failed');
    }
  };
  const onMessage = (raw: unknown) => { void handle(raw); };
  const onDisconnect = () => {
    ++generation;
    state = 'stopping';
    // Parent failure never kills active work. A replacement supervisor must prove
    // that the daemon ownership lock is free before starting another process.
    void Promise.resolve().then(options.pause).then(shutdown).then(() => process.exit(0)).catch(fatal);
  };
  process.on('message', onMessage);
  process.on('disconnect', onDisconnect);
  return {
    announceReady() {
      // Initialization may finish after the parent has requested shutdown or died.
      if (announced || state === 'stopping') return;
      if (state !== 'starting') throw new Error('Unexpected daemon readiness');
      announced = true;
      state = 'paused';
      send('ready');
    },
    dispose() { process.off('message', onMessage); process.off('disconnect', onDisconnect); },
  };
}
