import { WebSocket } from 'ws';
import { UpdateClientReportSchema, UpdateConnectionReadySchema, UpdatePublishSchema,
  updateControlUrl, type ComputerClient, type UpdatePublish } from '@lucidity/shared';

/** Owned by the supervisor, so a child daemon restart does not disconnect progress. */
export function connectUpdateControl(options: {
  computerId: string;
  credentials: () => { apiUrl: string; apiKey: string };
  onClient: (client: ComputerClient) => void;
  retryMs?: number;
}) {
  let socket: WebSocket | undefined, ready = false, stopped = false;
  let retry: NodeJS.Timeout | undefined, watchdog: NodeJS.Timeout | undefined;
  let latest: UpdatePublish | undefined;
  let attempts = 0;
  const send = () => {
    if (!ready || !socket || socket.readyState !== WebSocket.OPEN || !latest) return;
    if (socket.bufferedAmount > 1024 * 1024) { socket.terminate(); return; }
    socket.send(JSON.stringify(latest));
  };
  const schedule = () => {
    if (!stopped) retry = setTimeout(connect, options.retryMs ?? Math.min(60_000, 1000 * 2 ** Math.min(attempts++, 6)));
  };
  const connect = () => {
    if (stopped) return;
    let ws: WebSocket;
    try {
      const { apiUrl, apiKey } = options.credentials();
      if (!apiKey.startsWith('luc_')) throw new Error('Missing computer credential');
      ws = new WebSocket(updateControlUrl(apiUrl, 'supervisor', options.computerId), {
        headers: { Authorization: `Bearer ${apiKey}` }, handshakeTimeout: 10_000, maxPayload: 128 * 1024,
        followRedirects: false,
      });
    } catch { schedule(); return; }
    socket = ws; ready = false;
    const alive = () => {
      if (socket !== ws || stopped) return;
      clearTimeout(watchdog);
      watchdog = setTimeout(() => ws.terminate(), 45_000);
    };
    ws.on('open', alive);
    ws.on('ping', alive);
    ws.on('message', (raw) => {
      if (socket !== ws || stopped) return;
      alive();
      try {
        const frame = JSON.parse(raw.toString());
        if (UpdateConnectionReadySchema.safeParse(frame).success) { ready = true; attempts = 0; send(); return; }
        if (!ready) return;
        const report = UpdateClientReportSchema.safeParse(frame);
        if (report.success) options.onClient({ deviceId: report.data.deviceId, releaseId: report.data.releaseId });
      } catch { /* Malformed or unsupported frames cannot trigger installation. */ }
    });
    ws.on('error', () => { /* close schedules reconnect without logging credentials. */ });
    ws.on('close', () => {
      if (socket !== ws) return;
      socket = undefined; ready = false; clearTimeout(watchdog); schedule();
    });
  };
  connect();
  return {
    publish(status: UpdatePublish) { latest = UpdatePublishSchema.parse(status); send(); },
    stop() {
      stopped = true; ready = false; clearTimeout(retry); clearTimeout(watchdog);
      const old = socket; socket = undefined; old?.terminate();
    },
  };
}
