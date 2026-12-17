import { createHash } from 'node:crypto';
import type { WebSocket } from 'ws';

const epochs = new Map<string, number>();
export function credentialEpoch(rawKey: string | undefined) {
  return rawKey?.startsWith('luc_pc_')
    ? epochs.get(createHash('sha256').update(rawKey).digest('hex')) ?? 0
    : 0;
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
  epochs.set(hash, (epochs.get(hash) ?? 0) + 1);
  for (const socket of sockets.get(hash) ?? [])
    socket.close(4401, 'Computer disconnected');
  sockets.delete(hash);
}
