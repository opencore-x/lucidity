import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, open, rename, rm, stat, readdir, utimes } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  ATTACHMENT_READ_CHUNK_BYTES,
  AttachmentReadResultSchema,
  ChatAttachmentSchema,
  type ChatAttachment,
  type AttachmentReadCommand,
  type AttachmentReadResult,
} from '@lucidity/shared';
import { ChatImageConnectionError, isChatImage } from './chatImageDownload.js';

const IMAGE_CHUNK_BYTES = 256 * 1024;
const SLOW_IMAGE_CHUNK_BYTES = 64 * 1024;
const PARTIAL_MAX_AGE = 60 * 60_000;

/** Verified local cache. Renderer URLs are opaque grants, valid only for this signed-in identity. */
export class ChatAttachmentCache {
  private pruning: Promise<void> = Promise.resolve();
  private revoked = new Set<string>();
  private pending = new Map<string, Promise<string>>();
  private resumeOffsets = new Map<string, number>();
  private assets = new Map<string, { identity: string; path: string; mediaType: string; authorize: () => void }>();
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
      const files: { path: string; size: number; at: number; partial: boolean }[] = [];
      for (const folder of await readdir(this.directory, { withFileTypes: true }).catch(() => [])) {
        if (!folder.isDirectory() || !/^[a-f0-9]{64}$/.test(folder.name)) continue;
        const directory = join(this.directory, folder.name);
        for (const file of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
          if (!file.isFile() || !/^[a-f0-9]{64}(\.part)?$/.test(file.name)) continue;
          const path = join(directory, file.name),
            info = await stat(path).catch(() => undefined);
          if (info) files.push({ path, size: info.size, at: info.mtimeMs, partial: file.name.endsWith('.part') });
        }
      }
      let total = files.reduce((sum, file) => sum + file.size, 0);
      for (const file of files.sort((a, b) => a.at - b.at)) {
        if (total <= this.maxBytes && !(file.partial && Date.now() - file.at > PARTIAL_MAX_AGE)) continue;
        const target = file.partial ? file.path.slice(0, -5) : file.path;
        if (this.pending.has(target)) continue;
        await rm(file.path, { force: true });
        this.resumeOffsets.delete(target);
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
    if (!asset || asset.identity !== this.identity()) return;
    try { asset.authorize(); return asset; } catch { return; }
  }

  private folder(identity: string, requestId: string, attachmentId: string) {
    const scope = createHash('sha256').update(JSON.stringify([identity, requestId, attachmentId])).digest('hex');
    return join(this.directory, scope);
  }

  /** Main-process Quick Look can stage cached bytes without making a source or transfer request. */
  async previewPath(workspaceId: string, requestId: string, input: ChatAttachment, authorize: () => void,
    source: () => Promise<string | undefined>) {
    const attachment = ChatAttachmentSchema.parse(input), identity = this.identity();
    if (!identity) throw new Error('Sign in to open this attachment.');
    const folder = this.folder(identity, requestId, attachment.id);
    const check = () => {
      authorize();
      if (identity !== this.identity()) throw new Error('The signed-in account or computer changed.');
      if (attachment.deleted || this.revoked.has(folder)) throw new Error('This attachment was deleted.');
    };
    check();
    const path = join(folder, attachment.sha256);
    const cached = await lstat(path).catch(() => undefined);
    check();
    // Quick Look checks the digest of its private snapshot before opening it.
    if (cached?.isFile() && cached.size === attachment.size) return path;
    const original = await source();
    check();
    return original ?? (await this.prepare(workspaceId, requestId, attachment, check)).path;
  }

  async prepare(
    workspaceId: string,
    requestId: string,
    input: ChatAttachment,
    authorize: () => void = () => {}
  ): Promise<{ url: string; path: string }> {
    const attachment = ChatAttachmentSchema.parse(input),
      identity = this.identity();
    if (!identity) throw new Error('Sign in to open this attachment.');
    authorize();

    const image = isChatImage(attachment.mediaType);
    const folder = this.folder(identity, requestId, attachment.id),
      path = join(folder, attachment.sha256);
    const check = () => {
      if (identity !== this.identity())
        throw new Error('The signed-in account or computer changed.');
      if (this.revoked.has(folder)) throw new Error('This attachment was deleted.');
    };
    if (attachment.deleted) {
      this.revoked.add(folder);
      for (const key of this.resumeOffsets.keys()) if (dirname(key) === folder) this.resumeOffsets.delete(key);
      for (const [key, value] of this.assets) if (dirname(value.path) === folder) this.assets.delete(key);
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
        const partial = path + '.part';
        const resumeAt = this.resumeOffsets.get(path) ?? 0;
        const partInfo = resumeAt ? await stat(partial).catch(() => undefined) : undefined;
        let offset = partInfo && partInfo.size >= resumeAt && Date.now() - partInfo.mtimeMs <= PARTIAL_MAX_AGE ? resumeAt : 0;
        const handle = await open(partial, offset ? 'r+' : 'w', 0o600);
        const chunkBytes = image ? (this.resumeOffsets.has(path) ? SLOW_IMAGE_CHUNK_BYTES : IMAGE_CHUNK_BYTES) : ATTACHMENT_READ_CHUNK_BYTES;
        const hash = createHash('sha256');
        try {
          if (offset) {
            await handle.truncate(offset);
            for await (const bytes of createReadStream(partial, { end: offset - 1 })) hash.update(bytes);
          }
          while (offset < attachment.size) {
            check();
            const length = Math.min(chunkBytes, attachment.size - offset);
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
              result.attachment.mediaType !== attachment.mediaType ||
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
            hash.update(bytes);
            offset += length;
          }
          if (hash.digest('hex') !== attachment.sha256)
            throw new Error('Attachment verification failed. Try again.');
          await handle.close();
          check();
          await rename(partial, path);
          check();
          this.resumeOffsets.delete(path);
          return path;
        } catch (error) {
          await handle.close().catch(() => {});
          if (image && error instanceof ChatImageConnectionError && identity === this.identity() && !this.revoked.has(folder)) {
            this.resumeOffsets.delete(path);
            this.resumeOffsets.set(path, offset);
            if (this.resumeOffsets.size > 256) this.resumeOffsets.delete(this.resumeOffsets.keys().next().value!);
            if (!offset) await rm(partial, { force: true });
          } else {
            this.resumeOffsets.delete(path);
            await rm(partial, { force: true });
          }
          if (this.revoked.has(folder)) await rm(path, { force: true });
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
      authorize();
      const key = [...this.assets].find(([key, asset]) => asset.path === path &&
        this.asset('lucidity-code://app' + key))?.[0] ?? '/__attachments/' + randomUUID();
      this.assets.delete(key);
      this.assets.set(key, { identity, path, mediaType: attachment.mediaType, authorize });
      if (this.assets.size > 256) this.assets.delete(this.assets.keys().next().value!);
      return { url: 'lucidity-code://app' + key, path };
    } finally {
      if (this.pending.get(path) === task) this.pending.delete(path);
      if (this.resumeOffsets.has(path)) await this.trim();
    }
  }
}
