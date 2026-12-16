import { z } from 'zod';
import { ControlDeviceProfileSchema } from './computer.js';

// These headers carry optional installation recognition only. They never authenticate a request.
export const DEVICE_INSTALLATION_PROOF_HEADER = 'X-Lucidity-Installation-Proof';
export const DEVICE_LOCAL_COMPUTER_PROOF_HEADER = 'X-Lucidity-Local-Computer-Proof';
export const DeviceInstallationProofSchema = z.string().regex(/^[a-f0-9]{64}$/);

export const RegisterDeviceSchema = ControlDeviceProfileSchema.extend({
  reminderDeviceId: z.string().uuid().optional(),
  installationId: z.string().min(1).max(128),
  appVersion: z.string().trim().min(1).max(120).optional(),
}).strict();
export const AccountDeviceSchema = ControlDeviceProfileSchema.extend({
  id: z.string().uuid(), installationId: z.string(),
  role: z.enum(['computer', 'access']), appVersion: z.string().nullable(),
  createdAt: z.string(), lastSeenAt: z.string(),
  sharedCredential: z.boolean(), current: z.boolean(), connected: z.boolean(), inControl: z.boolean(),
  installationGroupId: z.uuid().optional(),
  computerGroupId: z.uuid().optional(),
  signedInAt: z.string().optional(),
  customName: z.boolean().optional(),
});
export const DeviceListSchema = z.object({ devices: z.array(AccountDeviceSchema), newDevices: z.array(z.string().uuid()) });
export type AccountDevice = z.infer<typeof AccountDeviceSchema>;
export type DeviceList = z.infer<typeof DeviceListSchema>;
export type RegisterDevice = z.infer<typeof RegisterDeviceSchema>;

export function availableDeviceName(base: string, existing: readonly string[]): string {
  const names = new Set(existing.map(name => name.toLocaleLowerCase('en-US')));
  if (!names.has(base.toLocaleLowerCase('en-US'))) return base;
  for (let number = 2; ; number++) {
    const suffix = ` ${number}`;
    const name = base.slice(0, 120 - suffix.length) + suffix;
    if (!names.has(name.toLocaleLowerCase('en-US'))) return name;
  }
}
