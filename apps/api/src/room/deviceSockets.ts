import type { WebSocket } from 'ws';

let epoch = 0;
const sockets = new Map<string, Set<WebSocket>>();
export const deviceEpoch = () => epoch;
const removals = new Set<(principal: string) => void>();
export function onDeviceDisconnected(listener: (principal: string) => void) { removals.add(listener); }
export function trackDevice(principal: string | undefined, socket: WebSocket | undefined) {
  if (!principal || !socket) return;
  const group = sockets.get(principal) ?? new Set<WebSocket>();
  group.add(socket); sockets.set(principal, group);
  socket.on('close', () => { group.delete(socket); if (!group.size) sockets.delete(principal); });
}
export function deviceConnected(principal: string) {
  return [...sockets.get(principal) ?? []].some(socket => socket.readyState === 1);
}
export function disconnectDevice(principal: string) {
  epoch++;
  for (const socket of sockets.get(principal) ?? []) socket.close(4401, 'Device removed. Sign in again.');
  sockets.delete(principal);
  for (const removed of removals) removed(principal);
}
