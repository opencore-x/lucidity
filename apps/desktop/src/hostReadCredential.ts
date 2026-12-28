import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { CredentialEncryption } from './auth.js';
import { hostReadCredentialSchema } from './hostReadClient.js';
import { z } from 'zod';

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const storedSchema = z.strictObject({
  credential: hostReadCredentialSchema,
  principal: z.string().regex(/^[a-f0-9]{64}$/),
  release: z.string().min(1).max(256),
});
export type StoredHostRead = z.infer<typeof storedSchema>;

/** A bearer can only resume with the same Desktop sign-in and exact build. */
export function hostReadPrincipal(credential: string) {
  return createHash('sha256').update(credential).digest('hex');
}

/** Main-process storage uses the existing OS-backed credential encryption.
 * Callers must invalidate their lifecycle before clearing persisted credentials.
 */
export class EncryptedFile<T> {
  private writing: Promise<unknown> = Promise.resolve();
  constructor(private readonly file: string, private readonly schema: z.ZodType<T>,
    private readonly encryption: CredentialEncryption, private readonly maxBytes: number) {}

  async load() {
    await this.writing;
    const handle = await open(this.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      .catch(error => { if (!missing(error)) throw error; });
    if (!handle) return;
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 ||
          info.size > this.maxBytes || !await this.encryption.available())
        throw Error('Encrypted credential storage is unavailable.');
      const buffer = Buffer.alloc(info.size);
      if ((await handle.read(buffer, 0, buffer.length, 0)).bytesRead !== info.size)
        throw Error('Encrypted credential changed.');
      return this.schema.parse(JSON.parse(await this.encryption.decrypt(buffer)));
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

  save(value: T, current = () => true) {
    const validated = this.schema.parse(value);
    return this.change(async () => {
      if (!current()) return;
      if (!await this.encryption.available()) throw Error('Encrypted credential storage is unavailable.');
      const data = await this.encryption.encrypt(JSON.stringify(validated));
      const temporary = `${this.file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, data, { flag: 'wx', mode: 0o600, flush: true });
        if (!current()) return;
        await rename(temporary, this.file);
        if (!current()) await unlink(this.file);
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

export class HostReadCredentialFile extends EncryptedFile<StoredHostRead> {
  constructor(directory: string, encryption: CredentialEncryption) {
    super(join(directory, 'host-read.enc'), storedSchema, encryption, 16_384);
  }
}
