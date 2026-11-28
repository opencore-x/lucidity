import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm, stat, readdir, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ATTACHMENT_READ_CHUNK_BYTES,
  AttachmentReadResultSchema,
  ChatAttachmentSchema,
  type ChatAttachment,
  type AttachmentReadCommand,
  type AttachmentReadResult,
} from '@lucidity/shared';

/** Verified local cache. Renderer URLs are opaque grants, valid only for this signed-in identity. */
export class ChatAttachmentCache {
  private pruning: Promise<void> = Promise.resolve();
  private revoked = new Set<string>();
  private pending = new Map<string, Promise<string>>();
  private assets = new Map<string, { identity: string; path: string; mediaType: string }>();
  constructor(
    private directory: string,
    private identity: () => string | undefined,
    private read: (
      workspaceId: string,
      command: AttachmentReadCommand
    ) => Promise<AttachmentReadResult>,
    private maxBytes = 1024 * 1024 * 1024
  ) {}

  private trim(): Promise<void> {
    const job = this.pruning.then(async () => {
      const files: { path: string; size: number; at: number }[] = [];
      for (const folder of await readdir(this.directory, { withFileTypes: true }).catch(() => [])) {
        if (!folder.isDirectory() || !/^[a-f0-9]{64}$/.test(folder.name)) continue;
        const directory = join(this.directory, folder.name);
        for (const file of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
          if (!file.isFile() || !/^[a-f0-9]{64}$/.test(file.name)) continue;
          const path = join(directory, file.name),
            info = await stat(path).catch(() => undefined);
          if (info) files.push({ path, size: info.size, at: info.mtimeMs });
        }
      }
      let total = files.reduce((sum, file) => sum + file.size, 0);
      for (const file of files.sort((a, b) => a.at - b.at)) {
        if (total <= this.maxBytes) break;
        if (this.pending.has(file.path)) continue;
        await rm(file.path, { force: true });
        total -= file.size;
        for (const [key, value] of this.assets)
          if (value.path === file.path) this.assets.delete(key);
      }
    });
    this.pruning = job.catch(() => {});
    return this.pruning;
  }

  asset(url: string) {
    const parsed = new URL(url);
    if (
      parsed.protocol !== 'lucidity-code:' ||
      parsed.hostname !== 'app' ||
      !parsed.pathname.startsWith('/__attachments/')
    )
      return;
    const asset = this.assets.get(parsed.pathname);
    return asset?.identity === this.identity() ? asset : undefined;
  }

  async prepare(
    workspaceId: string,
    requestId: string,
    input: ChatAttachment
  ): Promise<{ url: string; path: string }> {
    const attachment = ChatAttachmentSchema.parse(input),
      identity = this.identity();
    if (!identity) throw new Error('Sign in to open this attachment.');

    const scope = createHash('sha256')
      .update(JSON.stringify([identity, requestId, attachment.id]))
      .digest('hex');
    const folder = join(this.directory, scope),
      path = join(folder, attachment.sha256);
    const check = () => {
      if (identity !== this.identity())
        throw new Error('The signed-in account or computer changed.');
      if (this.revoked.has(path)) throw new Error('This attachment was deleted.');
    };
    if (attachment.deleted) {
      this.revoked.add(path);
      for (const [key, value] of this.assets) if (value.path === path) this.assets.delete(key);
      await rm(folder, { recursive: true, force: true });
      throw new Error('This attachment was deleted.');
    }
    check();
    let task = this.pending.get(path);
    if (!task) {
      task = (async () => {
        check();
        if ((await stat(path).catch(() => null))?.size === attachment.size) return path;
        await mkdir(folder, { recursive: true, mode: 0o700 });
        const partial = path + '.part',
          handle = await open(partial, 'w', 0o600);
        const hash = createHash('sha256');
        try {
          for (let offset = 0; offset < attachment.size; ) {
            check();
            const length = Math.min(ATTACHMENT_READ_CHUNK_BYTES, attachment.size - offset);
            const result = AttachmentReadResultSchema.parse(
              await this.read(workspaceId, {
                attachmentId: attachment.id,
                requestId,
                offset,
                length,
              })
            );
            check();
            if (
              result.attachment.deleted ||
              result.attachment.id !== attachment.id ||
              result.attachment.size !== attachment.size ||
              result.attachment.sha256 !== attachment.sha256 ||
              result.offset !== offset ||
              result.base64.length > Math.ceil(length / 3) * 4
            )
              throw new Error('The attachment changed. Refresh the conversation and try again.');
            const bytes = Buffer.from(result.base64, 'base64');
            if (
              bytes.length !== length ||
              bytes.toString('base64') !== result.base64 ||
              result.eof !== (offset + length === attachment.size)
            )
              throw new Error('The attachment download was incomplete. Try again.');
            hash.update(bytes);
            let written = 0;
            while (written < bytes.length) {
              const result = await handle.write(
                bytes,
                written,
                bytes.length - written,
                offset + written
              );
              if (!result.bytesWritten)
                throw new Error('The attachment cache could not be written.');
              written += result.bytesWritten;
            }
            offset += length;
          }
          if (hash.digest('hex') !== attachment.sha256)
            throw new Error('Attachment verification failed. Try again.');
          await handle.close();
          check();
          await rename(partial, path);
          check();
          return path;
        } catch (error) {
          await handle.close().catch(() => {});
          await rm(partial, { force: true });
          if (this.revoked.has(path)) await rm(path, { force: true });
          throw error;
        }
      })();
      this.pending.set(path, task);
    }
    try {
      await task;
      check();
      const now = new Date();
      await utimes(path, now, now).catch(() => {});
      await this.trim();
      check();
      const key = '/__attachments/' + randomUUID();
      this.assets.set(key, { identity, path, mediaType: attachment.mediaType });
      if (this.assets.size > 256) this.assets.delete(this.assets.keys().next().value!);
      return { url: 'lucidity-code://app' + key, path };
    } finally {
      if (this.pending.get(path) === task) this.pending.delete(path);
    }
  }
}
