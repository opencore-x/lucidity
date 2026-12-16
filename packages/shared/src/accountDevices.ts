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

export interface AccountDeviceGroup {
  id: string;
  role: AccountDevice['role'];
  primary: AccountDevice;
  devices: AccountDevice[];
  pending: boolean;
  sharedInstallationId: boolean;
}

/** Group only server-verified installations and same-computer links. Every sign-in remains actionable. */
export function groupAccountDevices(list: DeviceList): AccountDeviceGroup[] {
  const installation = (device: AccountDevice) => device.installationGroupId ?? device.id;
  const hosts = new Set(list.devices.filter(device => device.role === 'computer').map(installation));
  const linkedHosts = new Map<string, Set<string>>();
  for (const device of list.devices) {
    if (!device.computerGroupId || !hosts.has(device.computerGroupId)) continue;
    const own = installation(device);
    const links = linkedHosts.get(own) ?? new Set<string>();
    links.add(device.computerGroupId);
    linkedHosts.set(own, links);
  }
  const pending = new Set(list.newDevices);
  const grouped = new Map<string, AccountDevice[]>();
  const claims = new Map<string, Set<string>>();
  for (const device of list.devices) {
    const own = installation(device);
    const links = device.role === 'access' ? linkedHosts.get(own) : undefined;
    const key = links?.size === 1 ? links.values().next().value! : own;
    const others = grouped.get(key) ?? [];
    others.push(device);
    grouped.set(key, others);
    // Public IDs never determine membership, even for rows using the same label.
    const claim = `${device.role}:${device.installationId}`;
    const claimed = claims.get(claim) ?? new Set<string>();
    claimed.add(own);
    claims.set(claim, claimed);
  }
  return [...grouped].map(([id, devices]) => {
    const hosts = devices.filter(device => device.role === 'computer');
    const ordered = [...devices].sort((a, b) => (a.signedInAt ?? a.createdAt).localeCompare(b.signedInAt ?? b.createdAt));
    const primary = hosts.find(device => device.customName) ?? ordered.find(device => device.customName) ??
      hosts[0] ?? ordered[0]!;
    return { id, role: hosts.length ? 'computer' as const : 'access' as const, primary, devices, pending: devices.some(device => pending.has(device.id)),
      sharedInstallationId: devices.some(device => (claims.get(`${device.role}:${device.installationId}`)?.size ?? 0) > 1) };
  });
}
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
