import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { CodeRequestSchema } from '@lucidity/shared';
import { FrozenCodeSendSchema, restoreFrozenCodeSend } from '@lucidity/shared/client-code-writes';
import type { CredentialEncryption } from './auth.js';
import { UploadedDocumentSchema } from './documentTypes.js';

const CodeDeliverySchema = z.object({
  identity: z.string(), workspaceId: z.string(), revision: z.string(),
  request: CodeRequestSchema, error: z.string().optional(),
  frozen: FrozenCodeSendSchema.optional(),
  submittedWhileIdle: z.boolean().optional(),
  previewImages: CodeRequestSchema.shape.images,
  uploadedDocuments: UploadedDocumentSchema.array().max(6).optional(),
  /** Saved before dispatch. Its images can still be uploading. */
  unsent: z.boolean().optional(),
  /** Saved without a usable route. Dispatch needs fresh relay control and account routing. */
  waitForReconnect: z.literal(true).optional(),
  /** An older outbox record prepared its images under the live controller. */
  retainControl: z.literal(true).optional(),
  needsImageUpload: z.boolean().optional(),
}).refine(item => !item.frozen || (!item.unsent && !item.waitForReconnect && !item.retainControl && item.revision === item.frozen.revision &&
  item.identity === JSON.stringify([item.frozen.scope.accountId, item.frozen.scope.computerId]) &&
  !!restoreFrozenCodeSend(item.frozen, item.request, body => createHash('sha256').update(body).digest('hex'))),
'The saved Code write scope or body changed.');
export type Delivery = z.infer<typeof CodeDeliverySchema>;
const ShellDeliverySchema = z.object({
  version: z.literal(2), identity: z.string(), workspaceId: z.string(), revision: z.string(), error: z.string().optional(),
  attempted: z.boolean(), createdAt: z.number(),
  request: z.object({ kind: z.literal('shell'), id: z.uuidv7(), command: z.string().trim().min(1).max(10000),
    repoId: z.string().min(1).max(1000), workerId: z.uuidv7().optional(), checkout: z.boolean().optional() }).strict(),
}).strict().refine(item => item.request.workerId ? !item.request.checkout : item.request.checkout === true, 'Select one saved workspace');
const DeliverySchema = z.union([CodeDeliverySchema, ShellDeliverySchema]);
export type ShellDelivery = z.infer<typeof ShellDeliverySchema>;
export type StoredDelivery = Delivery | ShellDelivery;
export const isShellDelivery = (item: StoredDelivery): item is ShellDelivery => item.request.kind === 'shell';
export interface DeliveryStore {
  list(identity: string): Promise<StoredDelivery[]>;
  put(delivery: StoredDelivery): Promise<void>;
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
  async list(identity: string): Promise<StoredDelivery[]> {
    await this.writing.catch(() => {});
    let names: string[];
    try { names = await readdir(this.folder(identity)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    await this.unlocked();
    const result: StoredDelivery[] = [];
    for (const name of names.filter(name => name.endsWith('.enc')).sort()) {
      const delivery = DeliverySchema.parse(JSON.parse(await this.encryption.decrypt(await readFile(path.join(this.folder(identity), name)))));
      if (delivery.identity !== identity || name !== `${delivery.request.id}.enc`) throw new Error('Saved message identity does not match.');
      result.push(delivery);
    }
    return result;
  }
  put(input: StoredDelivery): Promise<void> {
    const delivery = DeliverySchema.parse(input);
    return this.write(async () => {
      await this.unlocked();
      const target = this.file(delivery.identity, delivery.request.id), temporary = `${target}.${randomUUID()}.tmp`;
      if (isShellDelivery(delivery)) {
        let previous: StoredDelivery | undefined;
        try { previous = DeliverySchema.parse(JSON.parse(await this.encryption.decrypt(await readFile(target)))); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        if (previous && (!isShellDelivery(previous) || previous.identity !== delivery.identity || previous.workspaceId !== delivery.workspaceId ||
          previous.revision !== delivery.revision || JSON.stringify(previous.request) !== JSON.stringify(delivery.request) ||
          (previous.attempted && !delivery.attempted))) throw new Error('Saved command input and dispatch history cannot change.');
      }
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
  private records = new Map<string, StoredDelivery>();
  async list(identity: string) { return structuredClone([...this.records.values()].filter(item => item.identity === identity)); }
  async put(delivery: StoredDelivery) { this.records.set(`${delivery.identity}:${delivery.request.id}`, structuredClone(delivery)); }
  async remove(identity: string, id: string) { this.records.delete(`${identity}:${id}`); }
}
