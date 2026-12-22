import { randomUUID } from 'node:crypto';
import { open, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { CredentialEncryption } from './auth.js';
import { hostReadCredentialSchema, type HostReadCredential } from './hostReadClient.js';

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** Main-process storage uses the existing OS-backed credential encryption.
 * Callers must invalidate their lifecycle before clearing persisted credentials.
 */
export class HostReadCredentialFile {
  private writing: Promise<unknown> = Promise.resolve();
  private readonly file: string;
  constructor(directory: string, private readonly encryption: CredentialEncryption) {
    this.file = join(directory, 'host-read.enc');
  }

  async load() {
    await this.writing;
    const handle = await open(this.file, 'r').catch(error => { if (!missing(error)) throw error; });
    if (!handle) return;
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 16_384 || !await this.encryption.available())
        throw Error('Host read credential storage is unavailable.');
      const buffer = Buffer.alloc(info.size);
      if ((await handle.read(buffer, 0, buffer.length, 0)).bytesRead !== info.size)
        throw Error('Host read credential changed.');
      return hostReadCredentialSchema.parse(JSON.parse(await this.encryption.decrypt(buffer)));
    } finally { await handle.close(); }
  }

  private change(action: () => Promise<void>) {
    const next = this.writing.catch(() => {}).then(action);
    this.writing = next;
    return next;
  }

  private async syncDirectory() {
    const directory = await open(dirname(this.file), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  }

  save(credential: HostReadCredential) {
    const validated = hostReadCredentialSchema.parse(credential);
    return this.change(async () => {
      if (!await this.encryption.available()) throw Error('Host read credential storage is unavailable.');
      const data = await this.encryption.encrypt(JSON.stringify(validated));
      const temporary = `${this.file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, data, { flag: 'wx', mode: 0o600, flush: true });
        await rename(temporary, this.file);
        await this.syncDirectory();
      } finally { await unlink(temporary).catch(error => { if (!missing(error)) throw error; }); }
    });
  }

  clear() {
    return this.change(async () => {
      try { await unlink(this.file); } catch (error) { if (missing(error)) return; throw error; }
      await this.syncDirectory();
    });
  }
}
