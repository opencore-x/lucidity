import { createHash } from 'node:crypto';
import type { WebSocket } from 'ws';

let epoch = 0;
export function credentialEpoch() {
  return epoch;
}

const sockets = new Map<string, Set<WebSocket>>();
export function trackCredential(
  rawKey: string | undefined,
  socket: WebSocket | undefined,
) {
  if (!socket || !rawKey?.startsWith('luc_pc_')) return;
  const hash = createHash('sha256').update(rawKey).digest('hex');
  const group = sockets.get(hash) ?? new Set<WebSocket>();
  group.add(socket);
  sockets.set(hash, group);
  socket.on('close', () => {
    group.delete(socket);
    if (!group.size) sockets.delete(hash);
  });
}
export function disconnectCredential(hash: string) {
  epoch++;
  for (const socket of sockets.get(hash) ?? [])
    socket.close(4401, 'Computer disconnected');
  sockets.delete(hash);
}
