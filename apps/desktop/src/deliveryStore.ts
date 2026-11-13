import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { CodeRequestSchema } from '@lucidity/shared';
import type { CredentialEncryption } from './auth.js';

const DeliverySchema = z.object({
  identity: z.string(), workspaceId: z.string(), revision: z.string(),
  request: CodeRequestSchema, error: z.string().optional(),
});
export type Delivery = z.infer<typeof DeliverySchema>;
export interface DeliveryStore {
  list(identity: string): Promise<Delivery[]>;
  put(delivery: Delivery): Promise<void>;
  remove(identity: string, id: string): Promise<void>;
}

/** Main-process storage, isolated by account and computer. Never overwrite unreadable drafts. */
export class FileDeliveryStore implements DeliveryStore {
  private writing: Promise<unknown> = Promise.resolve();
  constructor(private directory: string, private encryption: CredentialEncryption) {}
  private folder(identity: string) { return path.join(this.directory, 'outbox', createHash('sha256').update(identity).digest('hex')); }
  private file(identity: string, id: string) { return path.join(this.folder(identity), `${z.uuidv7().parse(id)}.enc`); }
  private async unlocked() {
    if (!await this.encryption.available()) throw new Error('Unlock your computer to save this message. Your draft is kept.');
  }
  private write<T>(action: () => Promise<T>): Promise<T> {
    const next = this.writing.catch(() => {}).then(action); this.writing = next; return next;
  }
  async list(identity: string): Promise<Delivery[]> {
    await this.writing.catch(() => {});
    let names: string[];
    try { names = await readdir(this.folder(identity)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    await this.unlocked();
    const result: Delivery[] = [];
    for (const name of names.filter(name => name.endsWith('.enc')).sort()) {
      const delivery = DeliverySchema.parse(JSON.parse(await this.encryption.decrypt(await readFile(path.join(this.folder(identity), name)))));
      if (delivery.identity !== identity || name !== `${delivery.request.id}.enc`) throw new Error('Saved message identity does not match.');
      result.push(delivery);
    }
    return result;
  }
  put(input: Delivery): Promise<void> {
    const delivery = DeliverySchema.parse(input);
    return this.write(async () => {
      await this.unlocked();
      const target = this.file(delivery.identity, delivery.request.id), temporary = `${target}.${randomUUID()}.tmp`;
      const bytes = await this.encryption.encrypt(JSON.stringify(delivery));
      await mkdir(this.folder(delivery.identity), { recursive: true, mode: 0o700 });
      try {
        await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx', flush: true });
        await rename(temporary, target);
      } finally { await rm(temporary, { force: true }); }
    });
  }
  remove(identity: string, id: string): Promise<void> {
    return this.write(() => rm(this.file(identity, id), { force: true }));
  }
}

export class MemoryDeliveryStore implements DeliveryStore {
  private records = new Map<string, Delivery>();
  async list(identity: string) { return structuredClone([...this.records.values()].filter(item => item.identity === identity)); }
  async put(delivery: Delivery) { this.records.set(`${delivery.identity}:${delivery.request.id}`, structuredClone(delivery)); }
  async remove(identity: string, id: string) { this.records.delete(`${identity}:${id}`); }
}
