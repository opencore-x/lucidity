import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ControlDeviceProfileSchema, type ControlDeviceProfile } from '@lucidity/shared';

export function macModelName(json: string): string | undefined {
  try {
    const name = JSON.parse(json).SPHardwareDataType?.[0]?.machine_name;
    if (typeof name === 'string' && /^Mac|^iMac/.test(name)) return name.slice(0, 120);
  } catch { /* Hardware information may be unavailable. */ }
}

export async function loadDeviceProfile(directory: string): Promise<ControlDeviceProfile> {
  try { return ControlDeviceProfileSchema.parse(JSON.parse(await readFile(join(directory, 'device-profile.json'), 'utf8'))); }
  catch { /* An automatic name is used until a custom name has been saved. */ }
  let name = process.platform === 'darwin' ? 'Mac' : process.platform === 'win32' ? 'Windows PC' : 'Linux PC';
  if (process.platform === 'darwin') {
    try {
      const result = await promisify(execFile)('/usr/sbin/system_profiler', ['SPHardwareDataType', '-json'], { timeout: 3000, maxBuffer: 100_000 });
      name = macModelName(result.stdout) ?? name;
    } catch { /* A generic model name is preferable to blocking startup. */ }
  }
  return { name, kind: 'desktop' };
}

export async function saveDeviceProfile(directory: string, profile: ControlDeviceProfile): Promise<void> {
  const value = ControlDeviceProfileSchema.parse(profile);
  await mkdir(directory, { recursive: true });
  const path = join(directory, 'device-profile.json');
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
  await rename(temporary, path);
}
