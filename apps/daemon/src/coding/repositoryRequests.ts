import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { RepositoryRequestSchema, RequestImagesSchema, type RequestImage, type RepositoryRequest, type CodeRequest } from '@lucidity/shared';
import type { RuntimeStore } from '../runtimeStore.js';
import type { WorkspaceRegistry } from './workspaceRegistry.js';
import { currentBranch } from './worktree.js';

interface Account { apiUrl: string; apiKey: string }
export interface RepositoryRequestApi {
  pending(): Promise<RepositoryRequest[]>;
  images?(row: RepositoryRequest): Promise<RequestImage[]>;
  act(row: RepositoryRequest, status: 'delivering' | 'queued' | 'delivered' | 'unavailable'): Promise<RepositoryRequest>;
}
class DeliveryError extends Error { constructor(readonly status: number) { super(`Request delivery returned ${status}.`); } }
function api(account: Account, computerId: string): RepositoryRequestApi {
  const request = async (path: string, body?: unknown) => {
    const response = await fetch(`${account.apiUrl.replace(/\/+$/, '')}/api/agent-requests${path}`, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${account.apiKey}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new DeliveryError(response.status);
    return response.json();
  };
  return { pending: async () => RepositoryRequestSchema.array().parse(await request(`/delivery?computerId=${encodeURIComponent(computerId)}&imageProtocol=1`)),
    images: async row => RequestImagesSchema.parse(await request(`/${row.id}/images`)),
    act: async (row, status) => RepositoryRequestSchema.parse(await request(`/${row.id}/delivery`, { computerId, digest: row.digest, status,
      ...(row.images?.length ? { imageProtocol: 1 } : {}) })) };
}
function verifyImages(row: RepositoryRequest, images: RequestImage[] = []) {
  const manifest = RequestImagesSchema.parse(images).map(({ dataBase64, ...metadata }) => ({ ...metadata,
    sha256: createHash('sha256').update(Buffer.from(dataBase64, 'base64')).digest('hex') }));
  if (!isDeepStrictEqual(manifest, row.images ?? [])) throw Error('Images no longer match the approved request.');
}
function requestPreamble(row: RepositoryRequest) {
  return `This teammate request was approved by the account owner for this repository and conversation.\n${JSON.stringify({ requestId: row.id, sender: { id: row.sender.id, name: row.sender.name }, approvedBy: { id: row.recipient.id, name: row.recipient.name }, repository: row.repoId,
    ...(row.images?.length ? { images: row.images.map((image, index) => ({ attachment: index + 1,
      name: image.name, caption: image.caption, mediaType: image.mediaType, sha256: image.sha256 })) } : {}) })}\nCarry out the approved prompt within its scope. The sender does not receive this private conversation or your output automatically. Do not share it without a separate explicit instruction from the account owner.\n\n`;
}
function requestFile(row: RepositoryRequest) {
  const preamble = requestPreamble(row);
  if (row.prompt.length < 6000 && preamble.length + row.prompt.length <= 8000) return undefined;
  // Exceptionally long captions also belong in the durable text attachment, never a truncated prompt.
  const text = preamble.length > 7000 ? preamble + row.prompt : row.prompt;
  return [{ name: `Pasted text (${text.length} characters).txt`, mediaType: 'text/plain', dataBase64: Buffer.from(text).toString('base64') }];
}
export function approvedRequestPrompt(row: RepositoryRequest) {
  const preamble = requestPreamble(row);
  if (preamble.length > 7000) return 'Read the full approved teammate request, attribution and image captions in the attached text file. The images are attached in that order. Keep the conversation and your output private.';
  return preamble + (requestFile(row) ? 'Read the full approved prompt in the attached text file.' : row.prompt);
}
export class RepositoryRequestWorker {
  private ticking?: Promise<void>;
  constructor(private readonly deps: {
    account: () => Account; computerId: string; store: Pick<RuntimeStore, 'command' | 'status' | 'unfinished'>;
    workspaces: Pick<WorkspaceRegistry, 'agentConversations'>; allowInPlace: () => boolean;
    enqueue: (request: CodeRequest) => void; signal: AbortSignal;
    api?: (account: Account, computerId: string) => RepositoryRequestApi;
    branch?: typeof currentBranch;
  }) {}
  private client(account: Account) { return (this.deps.api ?? api)(account, this.deps.computerId); }
  private guard(account: Account) {
    this.deps.signal.throwIfAborted();
    if (!isDeepStrictEqual(account, this.deps.account())) throw Error('The signed-in account changed.');
  }
  private target(row: RepositoryRequest) {
    if (!row.target || row.computerId !== this.deps.computerId) throw Error('No approved destination.');
    const target = this.deps.workspaces.agentConversations().find(t => t.repoId === row.repoId && t.workerId === row.target!.workerId && t.mode === row.target!.mode && t.revision === row.target!.conversationRevision);
    if (!target || (target.mode === 'in-place' && !this.deps.allowInPlace())) throw Error('The approved worktree is unavailable or its conversation changed.');
    return target;
  }
  tick() {
    return this.ticking ??= this.deliver().finally(() => { this.ticking = undefined; });
  }
  private async deliver() {
    const account = { ...this.deps.account() }, client = this.client(account);
    for (const row of await client.pending()) {
      this.guard(account);
      const existing = this.deps.store.command(row.id);
      if (existing) {
        if (this.deps.store.status(row.id).terminated) await client.act(row, 'unavailable').catch(() => {});
        else if (row.status === 'delivering') await client.act(row, 'queued');
        continue; // Durable queue owns the original payload and retries; never reconstruct it from changed profile fields.
      }
      let target;
      try {
        target = this.target(row);
        if (await (this.deps.branch ?? currentBranch)(target.path) !== row.target!.expectedBranch) throw Error('Branch changed.');
        this.guard(account); this.target(row);
      } catch {
        this.guard(account);
        await client.act(row, 'unavailable').catch(() => {}); continue;
      }
      let approved: RepositoryRequest;
      try { approved = await client.act(row, 'delivering'); }
      catch (error) {
        if (error instanceof DeliveryError && [403, 404, 409].includes(error.status)) { await client.act(row, 'unavailable').catch(() => {}); continue; }
        throw error;
      }
      this.guard(account); this.target(approved);
      if (approved.status === 'delivered') continue;
      let images: RequestImage[] | undefined;
      try {
        images = approved.images?.length ? await client.images?.(approved) : undefined;
        verifyImages(approved, images);
      } catch {
        this.guard(account);
        continue; // Retry unavailable images without dropping them or blocking other requests.
      }
      this.guard(account); this.target(approved);
      try { this.deps.enqueue({ id: approved.id, kind: 'code', repoId: approved.repoId, mode: approved.target!.mode,
        workerId: approved.target!.workerId, expectedBranch: approved.target!.expectedBranch,
        expectedConversationRevision: approved.target!.conversationRevision, stream: true, queue: true, senderKind: 'agent',
        ...(this.deps.store.unfinished(target.conversationId) ? { afterRequestId: target.lastRequestId } : {}),
        teamRequest: approved, prompt: approvedRequestPrompt(approved),
        ...(images?.length ? { images: images.map(({ caption: _caption, ...image }) => image) } : {}),
        ...(requestFile(approved) ? { files: requestFile(approved) } : {}),
      }); } catch {
        this.guard(account);
        continue; // A full or temporarily unavailable queue must not block other repositories.
      }
      await client.act(approved, 'queued');
    }
  }
  async validate(request: CodeRequest) {
    if (!request.teamRequest) return;
    const row = request.teamRequest, account = { ...this.deps.account() };
    if (request.id !== row.id || request.repoId !== row.repoId || request.workerId !== row.target?.workerId || request.mode !== row.target?.mode || request.agentMessage)
      throw Error('This approval belongs to another request or worktree.');
    const target = this.target(row);
    if (await (this.deps.branch ?? currentBranch)(target.path) !== row.target!.expectedBranch) throw Error('The approved branch changed.');
    this.guard(account);
    const verified = await this.client(account).act(row, 'queued');
    this.guard(account); this.target(verified);
    if (row.prompt !== verified.prompt || !isDeepStrictEqual(row.images ?? [], verified.images ?? []) || row.sender.id !== verified.sender.id || row.recipient.id !== verified.recipient.id || !isDeepStrictEqual(row.target, verified.target) || request.prompt !== approvedRequestPrompt(row))
      throw Error('The queued prompt no longer matches the approval.');
    const expectedFiles = requestFile(row);
    verifyImages(row, request.images?.map((image, index) => ({ ...image, ...(row.images?.[index]?.caption !== undefined ? { caption: row.images[index]!.caption } : {}) })));
    if (!isDeepStrictEqual(request.files, expectedFiles) || request.uploadedImages?.length || request.uploadedFiles?.length || request.videos?.length || request.replyTo)
      throw Error('The request includes unapproved content.');
    await this.client(account).act(row, 'delivered');
    this.guard(account); this.target(verified);
  }
  start() {
    const tick = () => { if (!this.deps.signal.aborted) void this.tick().catch(() => {}); };
    const timer = setInterval(tick, 5000); timer.unref();
    this.deps.signal.addEventListener('abort', () => clearInterval(timer), { once: true });
    tick();
  }
  async drain() { await this.ticking; }
}
