import { randomBytes, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DeviceInstallationProofSchema } from './accountDevices.js';

export const COMPUTER_INSTALLATION_PROOF_FILE = 'computer-installation-proof';

export function readDeviceProof(file: string): string | undefined {
  try { return DeviceInstallationProofSchema.safeParse(readFileSync(file, 'utf8').trim()).data; }
  catch { return undefined; }
}

/** Publish a complete, private file without replacing a proof another process already owns. */
export function loadOrCreateDeviceProof(file: string): string | undefined {
  try {
    const saved = readFileSync(file, 'utf8').trim();
    return DeviceInstallationProofSchema.safeParse(saved).data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return undefined;
  }

  const temporary = `${file}.${randomUUID()}.tmp`;
  const proof = randomBytes(32).toString('hex');
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(temporary, proof, { mode: 0o600, flag: 'wx' });
    linkSync(temporary, file);
    return proof;
  } catch {
    return readDeviceProof(file);
  } finally {
    try { unlinkSync(temporary); } catch { /* No temporary file was created. */ }
  }
}
