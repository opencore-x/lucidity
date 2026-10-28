import { z } from 'zod';
import { DAEMON_UPDATE_PROTOCOL, DaemonUpdateStatusSchema } from './daemonUpdates.js';
import { ComputerClientSchema } from './releaseCompatibility.js';

export const UpdateDeviceStateSchema = ComputerClientSchema.extend({
  state: z.enum(['ready', 'update_app', 'update_computer', 'unknown_release']),
  protocol: z.number().int().positive().max(1000).nullable(),
}).strict();
export const UpdateClientReportSchema = ComputerClientSchema.extend({
  type: z.literal('update_client'), protocol: z.literal(DAEMON_UPDATE_PROTOCOL),
}).strict();
// No URL, shell command, selected version or account identity comes from a phone.
export const UpdateClientHelloSchema = UpdateClientReportSchema.omit({ deviceId: true });
export const UpdatePublishSchema = z.object({
  type: z.literal('update_status'), protocol: z.literal(DAEMON_UPDATE_PROTOCOL),
  status: DaemonUpdateStatusSchema.strict(),
  devices: z.array(UpdateDeviceStateSchema).max(256),
}).strict();
export const UpdateConnectionReadySchema = z.object({
  type: z.literal('update_connected'), protocol: z.literal(DAEMON_UPDATE_PROTOCOL),
}).strict();
export const UpdatePhoneStateSchema = z.object({
  type: z.literal('update_state'), protocol: z.literal(DAEMON_UPDATE_PROTOCOL),
  connected: z.boolean(), computerId: z.string().min(1).max(128).nullable(),
  status: DaemonUpdateStatusSchema.nullable(),
  device: UpdateDeviceStateSchema.nullable(),
}).strict();
export type UpdatePublish = z.infer<typeof UpdatePublishSchema>;
export type UpdatePhoneState = z.infer<typeof UpdatePhoneStateSchema>;

export function updateControlUrl(apiUrl: string, role: 'phone' | 'supervisor', deviceId: string): string {
  const url = new URL('/api/computer-updates', apiUrl);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    throw new Error('Update control requires HTTPS (or loopback for tests)');
  if (url.username || url.password) throw new Error('Credentials must not appear in update URLs');
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.search = new URLSearchParams({ role, device: deviceId, protocol: String(DAEMON_UPDATE_PROTOCOL) }).toString();
  return url.toString();
}
