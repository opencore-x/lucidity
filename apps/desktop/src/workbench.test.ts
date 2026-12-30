import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket, WebSocketServer } from 'ws';
import { uuidv7 } from 'uuidv7';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { RoomClient, RoomRequestError, RoomRequestTimeoutError, type RoomFrame } from '@lucidity/shared/room-client';
import { CODE_TURN_TRACE_PREFIX, createCodeTurnTrace, type CodeTurnTraceRecord, HarnessRequestSchema, CodeRequestSchema, computerAvailability, type AiUsage, type ProviderHealth, type WorkspaceRun, type WorkspaceModelPreferences, type WorkerWorkspace, type WorkspaceSnapshot, type WorktreeOperation, type ShellCommand, type FrozenCodeSend, WORKTREE_UNAVAILABLE_CODE } from '@lucidity/shared';
import { workspaceAurora } from '../renderer/workspaceStatus';
import { requestBatchMode } from '../renderer/batchMode';
import { FileDeliveryStore, MemoryDeliveryStore, isShellDelivery, type DeliveryStore } from './deliveryStore.js';
import { ImageUploads } from './imageUploads.js';
import { AttachmentConnectionError } from './attachmentUpload.js';
import { RemoteWorkbench, type WorkbenchConnection } from './workbench.js';
import type { Snapshot, HostEvent } from './protocol.js';
import type { HostReadRequest, HostReadResult } from './hostReadClient.js';

const config = {
  chatProvider: 'claude', codeProvider: 'claude', chatModel: 'sonnet', codeModel: 'opus', chatEffort: 'low', codeEffort: 'high',
  reflect: false, allowInPlace: true, briefingTime: '08:00', weeklyReview: false, weeklyReviewDay: 0, weeklyReviewTime: '18:00',
  delivery: 'stdout', machineName: 'Fixture', timezone: null, capabilities: { tasks: false, memory: false, connected: false },
  agentMode: 'off', apiUrl: 'http://fixture', chatPort: 4849, shellCwd: '/fixture', vaultPath: '/fixture', notesPath: null,
  workspaceRoot: null, repos: [{ id: 'repo', path: '/fixture/repo' }], repoRoots: [], hasOauthToken: false,
};
const fixtureTimeout = setTimeout;
async function until(condition: () => boolean, attempts = 300) {
  for (let i = 0; i < attempts; i++) { if (condition()) return; await new Promise((r) => fixtureTimeout(r, 10)); }
  assert.fail('The fixture did not reach the expected state.');
}
async function fixture(navigation = false, imagePreviews = false, resume = 'canonical-phone-session', shellSupport = false, deliverySupport = false, settings = config) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => wss.once('listening', resolve));
  const address = wss.address(); if (!address || typeof address === 'string') throw new Error('No TCP port');
  const port = address.port;
  const requests: RoomFrame[] = [], runs = new Map<string, WorkspaceRun>();
  const workerHistory = new Map<string, WorkspaceRun[]>();
  const requestDigests = new Map<string, string>();
  const preferences = new Map<string, WorkspaceModelPreferences>();
  const shellCommands: ShellCommand[] = [];
  let shellHandler: ((op: any) => unknown) | undefined;
  const openedCheckouts = new Set(['repo']);
  const workers: WorkerWorkspace[] = [];
  let workspaceRevision = 0;
  let orchestration: WorkspaceSnapshot['orchestration'];
  const workspaceScope = (repoIds = ['repo', 'unused']) => ({ repoIds, revision: workspaceRevision });
  let archiveError: string | undefined;
  let inspectError: string | undefined;
  let deliveryCheck: ((finish: (state?: 'accepted' | 'missing' | 'unavailable', revision?: string, error?: string) => void) => void) | undefined;
  let holdInspection: ((release: () => void) => void) | undefined;
  // Like the computer, refuse a new message that was written for a conversation that has since changed.
  let conversationRevision = '0';
  const recoveries = new Map<string, { reviewId: string; continuationId: string; continuedAt?: string }>();
  const providers: Record<'claude' | 'codex', ProviderHealth> = {
    claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' },
  };
  let fastSupported: boolean | undefined;
  let modelCheck: ((provider: 'claude' | 'codex', finish: (error?: string, publish?: boolean, responseProvider?: 'claude' | 'codex') => void) => void) | undefined;
  let accountUsageCheck: ((query: unknown, finish: (result: unknown) => void) => void) | undefined;
  let accountRoutes: ((finish: (conflict?: boolean | 'unknown' | 'unlocked', revision?: number) => void, fail: () => void) => void) | undefined;
  let handleFileUpload: ((envelope: RoomFrame, reply: (frame: RoomFrame) => void) => void) | undefined;
  let usageCheck: ((provider: AiUsage['provider'], finish: (usage: AiUsage) => void) => void) | undefined;
  let computer = 'host-one', holdAcceptance = false;
  let fileText = 'Shared source', runCommand = '', gitBranch = 'main';
  const file = () => ({ path: 'file.txt', text: fileText, version: createHash('sha256').update(fileText).digest('hex') });
  let holdHistory: ((release: () => void) => void) | undefined;
  let historyHandler: ((command: any, release: (error?: string) => void) => void) | undefined;
  let holdModelPreferences: ((release: () => void) => void) | undefined;
  let holdCreate: ((release: () => void) => void) | undefined;
  let failUnusedHistory = false;
  let repliesAvailable = true, queuePauseAvailable = true;
  let imageUploadsAvailable = false;
  const uploadedSizes = new Map<string, number>();
  const uploadedMetadata = new Map<string, any>();
  let replySourceAvailable = true;
  let steeringAvailable = true, draftsAvailable = true, imageSteeringAvailable = true;
  let cancelHandler: ((targetId: string) => void) | undefined;
  let holdQueueControl: ((finish: (accepted: boolean, message?: string, queueSteerUnavailable?: 'linked-reply' | 'turn-changed') => void) => void) | undefined;
  let holdSteer: ((finish: (accepted: boolean) => void) => void) | undefined;
  let muteQueuePush = false;
  const presence = (readOnly = true) => ({ type: 'presence' as const, readOnly, daemonConnected: true,
    runtime: { protocol: 1, features: ['code', ...(accountRoutes ? ['provider-accounts'] : []), ...(navigation ? ['desktop-navigation'] : []), ...(repliesAvailable ? ['message-replies'] : []), 'file-attachments', ...(imageUploadsAvailable ? ['file-upload', 'image-uploads', 'chat-attachments'] : []), 'models', ...(usageCheck ? ['usage'] : []), ...(accountUsageCheck ? ['account-usage'] : []), 'workspace-io', 'clone-repository', 'queue-control', 'queue-status', 'queue-batch', ...(queuePauseAvailable ? ['queue-pause'] : []), ...(deliverySupport ? ['durable-delivery'] : []), ...(shellSupport ? ['shell-commands', 'shell-receipts'] : []), ...(draftsAvailable ? ['queue-draft'] : []), ...(steeringAvailable ? ['steer', 'steer-unavailable-receipt'] : []), ...(imageSteeringAvailable ? ['steer-images'] : []), ...(imagePreviews ? ['image-preview'] : [])], permissions: ['coding'], defaults: { chat: 'claude' as const, code: 'claude' as const }, providers },
    computer: { id: computer, name: 'Fixture host', pairedAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() } });
  const broadcast = (frame: RoomFrame) => { for (const socket of wss.clients) if (socket.readyState === 1) socket.send(JSON.stringify(frame)); };
  const append = (id: string, event: RoomFrame) => {
    const run = runs.get(id)!;
    const frame = { ...event, requestId: id, seq: run.frames.length + 1 };
    run.frames.push(frame); run.terminated ||= ['done', 'error', 'cancelled'].includes(String(event.type));
    if (!muteQueuePush || (event.type !== 'queue_state' && !event.queueAction)) broadcast(frame);
    return frame;
  };
  const accept = (request: RoomFrame, state = request.afterRequestId ? 'queued' : 'running') => {
    const id = String(request.id);
    if (request.kind === 'code') requestDigests.set(id, createHash('sha256').update(JSON.stringify(CodeRequestSchema.parse(request))).digest('hex'));
    runs.set(id, { requestId: id, prompt: String(request.prompt), replyTo: request.replyTo as WorkspaceRun['replyTo'], frames: [], terminated: false,
      ...(Array.isArray(request.files) ? { fileNames: request.files.map(file => file.name) } : {}),
      ...(Array.isArray(request.uploadedFiles) ? { fileNames: request.uploadedFiles.map(id => uploadedMetadata.get(id)?.name) } : {}),
      ...(request.handoff ? { handoff: { from: (request.handoff as { from: 'claude' | 'codex' }).from, to: request.provider as 'claude' | 'codex' } } : {}) });
    if (request.recoveryOf) {
      runs.get(String(request.recoveryOf))!.reviewedContinuationId = id;
      recoveries.get(String(request.recoveryOf))!.continuedAt = new Date().toISOString();
    }
    append(id, { type: 'accepted', scope: { kind: 'code', repoId: 'repo', mode: 'in-place' } });
    append(id, { type: 'queue_state', state });
  };
  const initial = uuidv7();
  accept({ id: initial, prompt: 'Started on my phone' });
  append(initial, { type: 'done', text: 'Saved answer from mobile', sessionId: resume });
  wss.on('connection', (socket, request) => {
    const takeover = new URL(request.url!, 'http://fixture').searchParams.get('takeover') === '1';
    socket.send(JSON.stringify(presence(!takeover)));
    socket.on('message', (raw) => {
      const envelope = JSON.parse(raw.toString());
      if (envelope.type === 'client_activity') return;
      const request = envelope.type === 'client_command' ? envelope.request : envelope; requests.push(request);
      const reply = (body: RoomFrame) => { if (socket.readyState === 1) socket.send(JSON.stringify({ requestId: request.id, ...body })); };
      if (request.t === 'ka') { reply({ t: 'kb' }); return; }
      if (request.kind === 'repos') reply({ kind: 'repos', repos: [{ id: 'repo', branch: 'main', allowInPlace: true }, { id: 'unused', branch: 'main', allowInPlace: true }] });
      if (request.kind === 'getConfig') reply({ kind: 'config', config: settings });
      if (request.kind === 'file-upload') {
        if (handleFileUpload) { handleFileUpload(envelope, reply); return; }
        const command = request.command as any;
        if (command.action === 'start') {
          uploadedSizes.set(command.fileId, command.size);
          const { action: _action, ...metadata } = command;
          uploadedMetadata.set(command.fileId, metadata);
        }
        reply({ kind: 'file-upload', receipt: { fileId: command.fileId, offset: uploadedSizes.get(command.fileId), ready: true } });
        return;
      }
      if (request.kind === 'provider-accounts') {
        accountRoutes?.((conflict = false, revision = 1) => reply({ kind: 'provider-accounts', accounts: {
          revision, exclusiveSupported: true, logins: [],
          accounts: [{ id: 'current', provider: 'codex', label: 'Work', source: 'current', status: 'signed-in' }],
          routing: { defaults: { codex: 'current', claude: 'current' },
            rules: conflict === 'unlocked' ? [] : [{ scope: 'organization', target: 'github.com/example', provider: 'codex', accountId: 'current', exclusive: true }] },
          workspaceRoutes: request.command.workspaces?.map((scope: { repoId: string }) => ({
            ...scope, revision: '0', ...(scope.repoId === 'unused' ? { state: 'exclusive', accountId: 'current' }
              : { state: conflict === 'unknown' ? 'unknown' : conflict ? 'conflict' : 'ordinary' }),
          })),
        } }), () => reply({ type: 'error', message: 'Connection interrupted' }));
        return;
      }
      if (request.kind === 'account-usage') {
        accountUsageCheck?.(request.query, result => reply({ kind: 'account-usage', result }));
        return;
      }
      if (request.kind === 'usage') {
        usageCheck?.(request.provider as AiUsage['provider'], usage => reply({ kind: 'usage', usage }));
        return;
      }
      if (request.kind === 'models') {
        const finish = (error?: string, publish = true, responseProvider = request.provider) => {
          if (error) { reply({ type: 'error', message: error }); return; }
          providers[request.provider as 'claude' | 'codex'] = { auth: 'authenticated', allowance: 'unknown' };
          if (publish) broadcast(presence(false));
          reply({ kind: 'models', provider: responseProvider, models: [{ ...(fastSupported !== undefined && { supportsFastMode: fastSupported, resolvedId: 'opus-concrete' }),
            id: responseProvider === 'claude' ? 'opus' : 'gpt-fixture', label: 'Fixture model', efforts: ['high'], isDefault: true, defaultEffort: 'high' }] });
        };
        if (modelCheck) modelCheck(request.provider, finish); else finish();
      }
      if (request.kind === 'workspaces') {
        const command = request.command;
        if (command.action === 'delivery-status') {
          const finish = (state = runs.has(command.requestId) ? 'accepted' : 'missing', revision = conversationRevision, error?: string) => {
            if (error) reply({ type: 'error', message: error });
            else reply({ kind: 'workspaces', snapshot: { workers: [], delivery: { requestId: command.requestId, state, revision,
              ...(state === 'accepted' ? { requestDigest: requestDigests.get(command.requestId) } : {}) } } });
          };
          if (deliveryCheck) deliveryCheck(finish); else finish();
        }
        else if (command.action === 'message-source') {
          reply({ kind: 'workspaces', snapshot: { workers: [], sourceResult: replySourceAvailable ? {
            status: 'available', role: 'user', text: 'Started on my phone', source: command.source ?? {
              version: 1, conversationId: 'saved', messageId: initial, requestId: initial, kind: 'prompt', revision: 'a'.repeat(64),
            },
          } : { status: 'unavailable', message: 'Original message removed' } } });
        }
        else if (command.action === 'inspect-run') {
          const release = () => {
            if (inspectError) { reply({ type: 'error', message: inspectError }); return; }
            let recovery = recoveries.get(command.requestId);
            if (!recovery) { recovery = { reviewId: uuidv7(), continuationId: uuidv7() }; recoveries.set(command.requestId, recovery); }
            reply({ kind: 'workspaces', snapshot: { workers: [], review: { ...recovery, requestId: command.requestId, prompt: runs.get(command.requestId)?.prompt, changes: '', diff: '', progress: '', evidence: 'Incomplete outcome', tools: [], unresolved: [], inspectedAt: new Date().toISOString(), workspace: '/fixture/repo' } } });
          };
          if (holdInspection) { const hold = holdInspection; holdInspection = undefined; hold(release); } else release();
        }
        else if (command.action === 'history') {
          if (failUnusedHistory && command.repoId === 'unused') { reply({ type: 'error', message: 'History unavailable' }); return; }
          if (navigation && command.open) openedCheckouts.add(command.repoId);
          const history = command.workerId ? workerHistory.get(command.workerId) ?? [] : command.repoId === 'repo' ? [...runs.values()] : [];
          const snapshot = structuredClone({ workers, runs: history, ...(!command.workerId ? { checkout: { repoId: command.repoId, conversationId: `checkout:${command.repoId}`, revision: '0', ...(command.repoId === 'repo' ? { resume } : {}) } } : {}) });
          const release = (error?: string) => error ? reply({ type: 'error', message: error }) : reply({ kind: 'workspaces', snapshot });
          if (historyHandler) historyHandler(command, release);
          else if (holdHistory) { const hold = holdHistory; holdHistory = undefined; hold(release); } else release();
        } else if (command.action === 'create') {
          workspaceRevision++;
          orchestration?.push({ repoId: command.repoId, workerId: command.workerId, mode: 'direct' });
          workers.push({ workerId: command.workerId, repoId: command.repoId, title: `Worktree ${7 + workers.length}`,
            brief: '', workspaceId: command.workerId, conversationId: `worker:${command.workerId}`, state: 'ready',
            createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
          if (holdCreate) {
            workers.at(-1)!.state = 'creating';
            broadcast({ kind: 'workspace-update', computerId: computer, snapshot: { workers, scope: workspaceScope() } });
            const hold = holdCreate; holdCreate = undefined;
            hold(() => reply({ kind: 'workspaces', snapshot: { workers, scope: workspaceScope() } }));
          } else reply({ kind: 'workspaces', snapshot: { workers, scope: workspaceScope() } });
        } else if (command.action === 'archive') {
          if (archiveError) { reply({ type: 'error', message: archiveError }); return; }
          const worker = workers.find(worker => worker.workerId === command.workerId && worker.repoId === command.repoId)!;
          worker.state = 'archived';
          workspaceRevision++;
          broadcast({ kind: 'workspace-update', computerId: computer, snapshot: { workers, scope: workspaceScope() } });
          reply({ kind: 'workspaces', snapshot: { workers: workers.filter(worker => worker.repoId === command.repoId), scope: workspaceScope([command.repoId]) } });
        } else if (command.action === 'rename') {
          const worker = workers.find(worker => worker.workerId === command.workerId && worker.repoId === command.repoId)!;
          worker.title = command.title.trim(); workspaceRevision++;
          reply({ kind: 'workspaces', snapshot: { workers, scope: workspaceScope() } });
        } else if (command.action === 'set-orchestration-mode') {
          workspaceRevision++;
          orchestration = orchestration?.map(item => item.repoId === command.repoId && item.workerId === command.workerId
            ? { ...item, mode: command.orchestrationMode, pending: false } : item);
          reply({ kind: 'workspaces', snapshot: { workers, scope: workspaceScope(), orchestration } });
        } else if (command.action === 'list') reply({ kind: 'workspaces', snapshot: { workers, scope: workspaceScope(), orchestration, ...(navigation ? { openedCheckouts: [...openedCheckouts] } : {}) } });
        else if (command.action === 'model-settings' || command.action === 'save-model-settings') {
          if (command.modelPreferences) preferences.set(command.provider, command.modelPreferences);
          const snapshot = structuredClone({ workers: [], modelPreferences: preferences.get(command.provider) ?? null });
          const release = () => reply({ kind: 'workspaces', snapshot });
          if (command.action === 'model-settings' && holdModelPreferences) {
            const hold = holdModelPreferences; holdModelPreferences = undefined; hold(release);
          } else release();
        } else reply({ type: 'error', message: 'Unsupported fixture command' });
      }
      if (request.kind === 'code' && !holdAcceptance) {
        const availability = computerAvailability(presence(false), 'online', 'code', request.provider);
        if (!availability.canSend) reply({ type: 'error', message: `${availability.title}. ${availability.detail}` });
        else if (request.expectedConversationRevision !== undefined && !runs.has(String(request.id)) && request.expectedConversationRevision !== conversationRevision)
          reply({ type: 'error', message: 'This conversation changed before your message arrived. Remove the saved message and send it in the current conversation.' });
        else accept(request);
      }
      if (request.kind === 'workspace-io') {
        const op = request.command.operation;
        if (op.action.startsWith('shell') && shellHandler) { reply({ kind: 'workspace-io', result: shellHandler(op) }); return; }
        if (op.action === 'info') reply({ kind: 'workspace-io', result: { path: '/fixture/repo', runCommand } });
        else if (op.action === 'changes') reply({ kind: 'workspace-io', result: { branch: gitBranch, head: 'fixture', files: [] } });
        else if (op.action === 'shellList') reply({ kind: 'workspace-io', result: shellCommands });
        else if (op.action === 'shellReceipt') {
          const saved = shellCommands.find(item => item.id === op.id);
          reply({ kind: 'workspace-io', result: saved ? { state: 'recorded', id: op.id, revision: '0', command: saved } : { state: 'missing', id: op.id, revision: '0' } });
        }
        else if (op.action === 'shellStart') {
          const command: ShellCommand = { id: op.id, command: op.command, output: 'first output', state: 'running', startedAt: Date.now(), truncated: false };
          shellCommands.push(command); reply({ kind: 'workspace-io', result: command });
        } else if (op.action === 'shellStop') {
          const command = shellCommands.find(item => item.id === op.id)!;
          command.state = 'cancelled'; command.finishedAt = Date.now(); reply({ kind: 'workspace-io', result: null });
        }
        else if (op.action === 'read') reply({ kind: 'workspace-io', result: op.format === 'image' ? { path: op.path, dataUrl: 'data:image/png;base64,fixture' } : file() });
        else if (op.action === 'save') {
          if (op.version !== file().version) reply({ kind: 'workspace-io', result: { ok: false, disk: file() } });
          else { fileText = op.text; reply({ kind: 'workspace-io', result: { ok: true, file: file() } }); }
        } else if (op.action === 'runSettings') { runCommand = op.command; reply({ kind: 'workspace-io', result: { runCommand } }); }
        else if (op.action === 'terminalRead') reply({ kind: 'workspace-io', result: { output: '', running: false, generation: '', cursor: 0, reset: true, truncated: false } });
        else reply({ type: 'error', message: 'Unsupported fixture editor operation' });
      }
      if (request.kind === 'pull') for (const frame of runs.get(request.targetId)?.frames ?? []) {
        if (Number(frame.seq) > request.sinceSeq) socket.send(JSON.stringify(frame));
      }
      if (request.kind === 'cancel') {
        if (cancelHandler) cancelHandler(request.targetId);
        else append(request.targetId, { type: 'cancelled' });
      }
      if (request.kind === 'permission') {
        append(request.targetId, { type: 'approval_resolved', id: request.approvalId }); reply({ kind: 'control', accepted: true });
      }
      if (request.kind === 'steer') {
        const finish = (accepted: boolean) => {
          const run = runs.get(request.targetId);
          if (accepted && run) run.steering = [...(run.steering ?? []), { id: request.id, prompt: request.prompt, afterSeq: Number(run.frames.at(-1)?.seq ?? 0) }];
          broadcast({ kind: 'control', requestId: request.id, accepted, message: accepted ? undefined : 'Steering rejected',
            ...(accepted ? { historyScope: { kind: 'code', repoId: 'repo', mode: 'in-place' } } : {}) });
        };
        if (holdSteer) holdSteer(finish); else finish(true);
      }
      if (request.kind === 'queue-control') {
        if (request.action === 'draft') {
          const original = requests.find(r => r.kind === 'code' && r.id === request.targetId);
          reply({ kind: 'control', accepted: !!original, queuedDraft: original ? { text: original.prompt, images: original.images, files: original.files,
            ...(request.includeUploadedFiles && Array.isArray(original.uploadedFiles) ? { uploadedFiles: original.uploadedFiles.map(id => uploadedMetadata.get(id)) } : {}) } : undefined });
          return;
        }
        const finish = (accepted: boolean, message?: string, queueSteerUnavailable?: 'linked-reply' | 'turn-changed') => {
          if (accepted && (request.action === 'pause' || request.action === 'resume')) {
            for (const run of runs.values()) if (!run.terminated) {
              const running = run.frames.some(frame => frame.type === 'queue_state' && frame.state === 'running');
              append(run.requestId, { type: 'queue_state', state: running ? 'running' : 'queued', paused: request.action === 'pause' });
            }
          } else if (accepted && request.action === 'reorder') {
            const rest = request.expectedOrder.filter((id: string) => id !== request.targetId);
            rest.splice(request.beforeId ? rest.indexOf(request.beforeId) : rest.length, 0, request.targetId);
            rest.forEach((id: string, queuePosition: number) => append(id, { type: 'queue_state', state: 'queued', queuePosition }));
          } else if (accepted && request.action.startsWith('batch-')) {
            const mode = request.action.slice('batch-'.length);
            for (const run of runs.values()) if (!run.terminated) {
              const running = run.frames.some(frame => frame.type === 'queue_state' && frame.state === 'running');
              append(run.requestId, { type: 'queue_state', state: running ? 'running' : 'queued', batch: { on: mode === 'on', mode } });
            }
          } else if (accepted) append(request.targetId, { type: 'cancelled', queueAction: request.action });
          reply({ kind: 'control', accepted, message, queueSteerUnavailable });
        };
        if (holdQueueControl) { const hold = holdQueueControl; holdQueueControl = undefined; hold(finish); }
        else finish(true);
      }
    });
  });
  let ensureCapability: WorkbenchConnection['ensureCapability'];
  const clients: RoomClient[] = [], workbenches: RemoteWorkbench[] = [];
  function desktop(account = 'owner', readLocal?: WorkbenchConnection['readLocal'], visible = () => true, store?: DeliveryStore,
    trace?: ReturnType<typeof createCodeTurnTrace>, verifiedCodeWrites?: WorkbenchConnection['verifiedCodeWrites'], askAgainMs?: number) {
    const events: HostEvent[] = [];
    let workReady = true;
    const client = new RoomClient({ url: `ws://127.0.0.1:${port}`, deviceId: uuidv7(), socket: (url) => new WebSocket(url), requestId: uuidv7, retryMs: 5 });
    const connection = { client, readLocal, verifiedCodeWrites, get ensureCapability() { return ensureCapability; }, get view() { return { auth: 'signed-in' as const, workReady, account: { id: account, name: 'Fixture', email: 'fixture@example.com' }, connected: client.connected, presence: client.presence }; }, subscribe: client.subscribe.bind(client) };
    const workbench = new RemoteWorkbench(connection, (event) => events.push(event), visible, { store, retryMs: 30, askAgainMs, trace });
    clients.push(client); workbenches.push(workbench); client.start();
    return { client, workbench, events, connection: connection as WorkbenchConnection, setAccount(value: string) { account = value; workbench.reconcile(); }, setWorkReady(value: boolean) { workReady = value; workbench.reconcile(); }, current: () => workbench.snapshot.workspaces[0]! };
  }
  return { desktop, requests, runs, append, accept, initial, workers, workerHistory, shellCommands,
    turnFrame: (frame: RoomFrame) => broadcast(frame),
    setRoles(value: WorkspaceSnapshot['orchestration']) { orchestration = value; },
    setGitBranch: (branch: string) => { gitBranch = branch; },
    automaticControl: (controllerId = 'phone', guarded = true) => broadcast({ ...presence(false), automaticControl: 1,
      ...(guarded ? { guardedCodeSend: 1, guardedFileUpload: 1 } : {}), controlRevision: 1, deviceId: 'desktop', controllerId }),
    onCancel: (handler: typeof cancelHandler) => { cancelHandler = handler; },
    advertiseReorder() {
      const frame = presence(false);
      frame.runtime.features.push('queue-reorder');
      broadcast(frame);
    },
    setQueuePauseAvailable(value: boolean) { queuePauseAvailable = value; broadcast(presence(false)); },
    setRepliesAvailable(value: boolean) { repliesAvailable = value; broadcast(presence(false)); },
    omitRuntime() { broadcast({ ...presence(false), runtime: null }); },
    setReplySourceAvailable(value: boolean) { replySourceAvailable = value; },
    onShell: (callback: typeof shellHandler) => { shellHandler = callback; },
    onDoctor: (callback: WorkbenchConnection['ensureCapability']) => { ensureCapability = callback; },
    setShellSupport: (value: boolean) => { shellSupport = value; broadcast(presence(false)); },
    holdCreate: (callback: (release: () => void) => void) => { holdCreate = callback; },
    workspaceUpdate: (snapshot: WorkspaceSnapshot) => broadcast({ kind: 'workspace-update', computerId: computer, snapshot }),
    repositoriesChanged: () => broadcast({ kind: 'repos', repos: [] }),
    setProviderHealth: (provider: 'claude' | 'codex', health: ProviderHealth) => { providers[provider] = health; broadcast(presence(false)); },
    supportFast: (value: boolean) => { fastSupported = value; },
    onModelCheck: (check: typeof modelCheck) => { modelCheck = check; },
    onAccountUsage: (check: typeof accountUsageCheck) => { accountUsageCheck = check; broadcast(presence()); },
    onAccountRoutes: (check: typeof accountRoutes) => { accountRoutes = check; },
    onFileUpload: (handle: typeof handleFileUpload) => { handleFileUpload = handle; },
    onUsageCheck: (check: typeof usageCheck) => { usageCheck = check; broadcast(presence()); },
    holdModelPreferences: (hold: typeof holdModelPreferences) => { holdModelPreferences = hold; },
    yieldControl: () => broadcast(presence(true)),
    setInspectError: (message?: string) => { inspectError = message; },
    onDeliveryCheck: (check?: typeof deliveryCheck) => { deliveryCheck = check; },
    resetConversation: (revision: string) => { conversationRevision = revision; },
    holdInspection: (callback: (release: () => void) => void) => { holdInspection = callback; },
    setArchiveError: (message?: string) => { archiveError = message; },
    archiveRemotely: (workerId: string) => {
      workers.find(worker => worker.workerId === workerId)!.state = 'archived';
      workspaceRevision++;
      broadcast({ kind: 'workspace-update', computerId: computer, snapshot: { workers, scope: workspaceScope() } });
    },
    holdQueueControl: (hold: NonNullable<typeof holdQueueControl>) => { holdQueueControl = hold; },
    holdSteer: (hold: NonNullable<typeof holdSteer>) => { holdSteer = hold; },
    muteQueuePush: () => { muteQueuePush = true; },
    setImageUploadsAvailable: () => { imageUploadsAvailable = true; broadcast(presence(false)); },
    setDraftsAvailable: (value: boolean) => { draftsAvailable = value; broadcast(presence(false)); },
    setImageSteeringAvailable: (value: boolean) => { imageSteeringAvailable = value; broadcast(presence(false)); },
    setSteeringAvailable: (value: boolean) => { steeringAvailable = value; broadcast(presence(false)); },
    failUnusedHistory: () => { failUnusedHistory = true; },
    holdAcceptance: () => { holdAcceptance = true; },
    resumeAcceptance: () => { holdAcceptance = false; },
    holdHistory: (callback: (release: () => void) => void) => { holdHistory = callback; },
    onHistory: (callback: typeof historyHandler) => { historyHandler = callback; },
    switchComputer: () => { computer = 'host-two'; runs.clear(); broadcast(presence()); },
    daemonOffline: () => broadcast({ ...presence(false), daemonConnected: false }),
    daemonOnline: () => broadcast(presence(false)),
    disconnect: () => { for (const socket of wss.clients) socket.terminate(); },
    async close() { for (const workbench of workbenches) workbench.close(); for (const client of clients) client.close(); for (const socket of wss.clients) socket.terminate(); await new Promise<void>((resolve) => wss.close(() => resolve())); },
  };
}

test('offline activation reads pinned Main and worker transcripts without opening them on the daemon', async () => {
  const f = await fixture(true);
  try {
    const repoId = 'repo', workerId = uuidv7(), now = new Date().toISOString();
    const worker = { repoId, workerId, workspaceId: workerId, conversationId: workerId,
      title: 'Offline worker', state: 'ready' as const, brief: '', createdAt: now, updatedAt: now };
    f.workers.push(worker);
    const d = f.desktop();
    await until(() => d.current()?.messages.some(message => message.text === 'Saved answer from mobile'));
    const main = d.current().id;
    const worktree = d.workbench.snapshot.workspaces.find(row => row.workerId === workerId)!.id;
    const computerId = d.connection.view.presence!.computer!.id;
    f.daemonOffline();
    await until(() => !d.workbench.snapshot.workReady);
    const before = f.requests.length;
    await d.workbench.call('activate', { workspaceId: main });
    assert.equal(f.requests.length, before);

    const reads: HostReadRequest[] = [];
    const reply = (request: HostReadRequest): HostReadResult => {
      assert.equal(request.kind, 'workspaces');
      const isolated = 'workerId' in request.command;
      return { status: 'ready', computerId, response: { kind: 'workspaces', requestId: request.id,
        snapshot: { workers: isolated ? [worker] : [],
          ...(isolated ? {} : { checkout: { repoId, revision: '0', conversationId: 'checkout:repo' } }),
          runs: [{ requestId: uuidv7(), prompt: isolated ? 'Offline worker read' : 'Offline Main read',
            frames: [], terminated: true }],
          ...(isolated ? {} : { nextBefore: 'older-run' }) } } };
    };
    let read = async (request: HostReadRequest) => reply(request);
    Object.assign(d.connection, { hostReads: { read: (request: HostReadRequest) => {
      reads.push(request);
      return read(request);
    } } });
    for (const [workspaceId, prompt] of [[main, 'Offline Main read'], [worktree, 'Offline worker read']]) {
      await d.workbench.call('activate', { workspaceId });
      assert.ok(d.workbench.snapshot.workspaces.find(row => row.id === workspaceId)?.messages.some(message => message.text === prompt));
    }
    const shown = (id: string) => d.workbench.snapshot.workspaces.find(row => row.id === id)!;
    // Older turns are on the computer: the saved page is not the start of the conversation.
    assert.deepEqual([shown(main).nextBefore, shown(main).olderHistoryStatus], ['older-run', 'ready']);
    assert.equal(shown(worktree).nextBefore, undefined);
    await d.workbench.call('olderHistory', { workspaceId: main });
    assert.equal(f.requests.length, before);
    assert.equal(shown(main).olderHistoryStatus, 'ready');
    assert.deepEqual(reads.map(input => input.kind === 'workspaces' && input.command), [
      { action: 'history', repoId, revision: '0', checkout: true },
      { action: 'history', repoId, revision: '0', workerId },
    ]);
    read = async (): Promise<HostReadResult> => ({ status: 'denied' });
    await assert.rejects(d.workbench.call('activate', { workspaceId: main }), /access could not be verified/);

    let release: ((value: HostReadResult) => void) | undefined;
    read = () => new Promise(resolve => { release = resolve; });
    const pending = d.workbench.call('activate', { workspaceId: main });
    assert.ok(release);
    // The new account asks the daemon for its own list, so keep hold of the earlier read.
    const held = reads.at(-1)!, finish = release;
    d.setAccount('replacement');
    finish(reply(held));
    await pending;
    assert.equal(d.workbench.snapshot.workspaces.length, 0);
    assert.equal(f.requests.length, before);
  } finally { await f.close(); }
});

test('orchestration keeps Main and worker names, binds children to this computer and confirms role changes', async () => {
  const f = await fixture(true);
  try {
    const repoId = 'repo', workerId = uuidv7(), now = new Date().toISOString();
    f.workers.push({ repoId, workerId, workspaceId: workerId, conversationId: workerId,
      title: 'Fix uploads', state: 'ready', brief: '', createdAt: now, updatedAt: now });
    f.setRoles([{ repoId, mode: 'orchestrator' }, { repoId, workerId, mode: 'worker' }]);
    const d = f.desktop();
    const view = () => d.workbench.snapshot.workspaces as (Snapshot['workspaces'][number] & {
      orchestrationMode?: string; canChangeOrchestration?: boolean; orchestratorWorkspaceId?: string;
    })[];
    await until(() => !!d.current() && !d.current().historyLoading);
    const main = d.current().id;
    assert.equal(view()[0]?.name, 'Main');
    const worker = view().find(item => item.workerId === workerId)!;
    assert.equal(worker.name, 'Fix uploads');
    assert.equal(worker.orchestratorWorkspaceId, main);
    const change = (workspaceId: string, mode: string) => d.workbench.call('setOrchestrationMode', { workspaceId, mode });
    await assert.rejects(change(main, 'direct'), /action was not sent/);
    d.client.takeControl();
    await until(() => !!view()[0]?.canChangeOrchestration);
    await assert.rejects(change(worker.id, 'direct'), /idle/);
    await assert.rejects(change(main, 'worker'), /Select Orchestrator/);
    await change(main, 'direct');
    assert.equal(view()[0]?.orchestrationMode, 'direct');
    assert.deepEqual(f.requests.filter(r => (r.command as { action?: string })?.action === 'set-orchestration-mode').map(r => r.command),
      [{ action: 'set-orchestration-mode', repoId, checkout: true, revision: '0', orchestrationMode: 'direct' }]);
    f.workspaceUpdate({ workers: f.workers, scope: { repoIds: [repoId], revision: 2 },
      orchestration: [{ repoId, mode: 'direct' }, { repoId, workerId, mode: 'direct' }] });
    await until(() => view().find(item => item.workerId === workerId)?.orchestrationMode === 'direct');
    assert.equal(view().find(item => item.workerId === workerId)?.orchestratorWorkspaceId, undefined);
  } finally { await f.close(); }
});

test('a Worker moved to another Orchestrator stays selected with its conversation', async () => {
  const f = await fixture(true);
  try {
    const repoId = 'repo', first = uuidv7(), second = uuidv7(), workerId = uuidv7(), now = new Date().toISOString();
    for (const [id, title] of [[first, 'First'], [second, 'Second'], [workerId, 'Fix uploads']] as const) {
      f.workers.push({ repoId, workerId: id, workspaceId: id, conversationId: id,
        title, state: 'ready', brief: '', createdAt: now, updatedAt: now });
    }
    const roles = (parentWorkerId: string) => [{ repoId, mode: 'direct' as const },
      { repoId, workerId: first, mode: 'orchestrator' as const }, { repoId, workerId: second, mode: 'orchestrator' as const },
      { repoId, workerId, mode: 'worker' as const, parentWorkerId }];
    f.setRoles(roles(first));
    const d = f.desktop();
    const rows = () => d.workbench.snapshot.workspaces;
    const row = (id: string) => rows().find(item => item.workerId === id)!;
    await until(() => !!row(workerId) && !d.current().historyLoading);
    await d.workbench.call('activate', { workspaceId: row(workerId).id });
    const selected = () => rows().find(item => item.id === d.workbench.snapshot.activeId)!;
    await until(() => !selected().historyLoading);
    const before = selected();
    assert.equal(before.workerId, workerId);
    assert.equal(before.orchestratorWorkspaceId, row(first).id);
    f.workspaceUpdate({ workers: f.workers, scope: { repoIds: [repoId], revision: 2 }, orchestration: roles(second) });
    await until(() => row(workerId).orchestratorWorkspaceId === row(second).id);
    assert.equal(d.workbench.snapshot.activeId, before.id);
    assert.equal(selected().workerId, workerId);
    assert.deepEqual(selected().messages, before.messages);
    assert.equal(rows().filter(item => item.workerId === workerId).length, 1);
  } finally { await f.close(); }
});

test('creating an orchestrator keeps the outgoing peer and copies only model preferences', async () => {
  const f = await fixture(true);
  try {
    f.setRoles([{ repoId: 'repo', mode: 'orchestrator' }]);
    const d = f.desktop();
    await until(() => !!d.current()?.messages.length);
    f.automaticControl();
    await until(() => !!d.current().canChangeOrchestration);
    const workspaceId = d.current().id;
    await d.workbench.call('settings', { workspaceId, provider: 'codex', model: 'gpt-fixture', effort: 'high',
      permissionMode: 'auto', runCommand: '' });
    const next = await d.workbench.call('newTask', { workspaceId, asOrchestrator: true }) as Snapshot;
    const peer = next.workspaces.find(row => row.id === next.activeId)!;
    assert.notEqual(peer.id, workspaceId);
    assert.equal(peer.orchestrationMode, 'orchestrator');
    assert.equal(peer.orchestratorWorkspaceId, undefined);
    assert.deepEqual([peer.provider, peer.model, peer.effort], ['codex', 'gpt-fixture', 'high']);
    assert.equal(next.workspaces.find(row => row.id === workspaceId)?.orchestrationMode, 'orchestrator');
    assert.equal(f.requests.some(request => request.kind === 'code'), false);
  } finally { await f.close(); }
});

test('a reused Agent worktree groups only during its own scoped orchestrator turn', async () => {
  const f = await fixture(true);
  try {
    preloadWorkers(f, 4);
    const repoId = 'repo', parent = preloadId(0), reused = preloadId(1), question = preloadId(2), retired = preloadId(3);
    const roles = (mode: 'direct' | 'orchestrator'): WorkspaceSnapshot['orchestration'] => [
      { repoId, workerId: parent, mode }, ...[reused, question, retired].map(workerId => ({ repoId, workerId, mode: 'direct' as const })),
    ];
    f.setRoles(roles('orchestrator'));
    const sourceConversationId = JSON.stringify(['code', repoId, parent]);
    const run = (workerId: string, message: string, outcome?: string, revision = '0'): WorkspaceRun => {
      const requestId = uuidv7();
      const packet = { version: 1, requestId, source: { repoId, conversationId: sourceConversationId, revision },
        target: { repoId, conversationId: JSON.stringify(['code', repoId, workerId]), revision: '0' },
        message, context: outcome ? { outcome } : undefined };
      return { requestId, prompt: 'Agent message\n' + JSON.stringify(packet), terminated: false,
        agentHandoff: { sender: 'Old name', sourceConversationId, message },
        frames: [{ seq: 1, type: 'queue_state', state: 'running' }] };
    };
    const assignment = run(reused, 'Check the installer.', 'Verify Windows setup');
    f.workerHistory.set(reused, [{ requestId: uuidv7(), prompt: 'Earlier manual work', frames: [], terminated: true }, assignment]);
    f.workerHistory.set(question, [run(question, 'What is the status?')]);
    f.workerHistory.set(retired, [run(retired, 'Check migration notes.', 'Verify schema', 'retired')]);
    const d = f.desktop();
    const row = (id: string) => d.workbench.snapshot.workspaces.find(w => w.workerId === id);
    await until(() => !!row(reused)?.hasActiveTurn && !!row(question)?.hasActiveTurn && !!row(retired)?.hasActiveTurn);
    assert.equal(row(reused)?.assignedByWorkspaceId, row(parent)!.id);
    assert.equal(row(reused)?.orchestrationMode, 'direct');
    assert.equal(row(reused)?.orchestratorWorkspaceId, undefined);
    assert.equal(row(question)?.assignedByWorkspaceId, undefined);
    assert.equal(row(retired)?.assignedByWorkspaceId, undefined);
    f.workspaceUpdate({ workers: f.workers, orchestration: roles('direct') });
    await until(() => row(parent)?.orchestrationMode === 'direct');
    assert.equal(row(reused)?.assignedByWorkspaceId, undefined);
    f.workspaceUpdate({ workers: f.workers, orchestration: roles('orchestrator') });
    await until(() => !!row(reused)?.assignedByWorkspaceId);
    f.turnFrame({ requestId: assignment.requestId, seq: 2, type: 'done', text: 'Checked' });
    await until(() => row(reused)?.hasActiveTurn === false);
    assert.equal(row(reused)?.assignedByWorkspaceId, undefined);
    assert.equal(row(reused)?.orchestrationMode, 'direct');
  } finally { await f.close(); }
});

test('a repository catalog push refreshes the desktop list', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const lists = () => f.requests.filter(request => request.kind === 'repos').length;
    const before = lists();
    f.repositoriesChanged();
    await until(() => lists() > before);
  } finally { await f.close(); }
});

test('file reads prefer the local host, fall back remotely, and discard a changed computer response', async () => {
  const f = await fixture(true);
  try {
    let mode = 'local', reads = 0, release: (() => void) | undefined;
    const d = f.desktop('owner', async (computer, command) => {
      if (command.operation.action !== 'read') return;
      assert.equal(computer, 'host-one'); reads++;
      if (mode === 'remote') return;
      if (mode === 'delay') await new Promise<void>(resolve => { release = resolve; });
      return { result: { path: 'file.txt', text: 'local file', version: 'fixture' } };
    });
    await until(() => !!d.current() && !d.current().historyLoading);
    const input = { workspaceId: d.current().id, path: 'file.txt' };
    assert.equal((await d.workbench.call('read', input) as any).text, 'local file');
    assert.equal(f.requests.some(r => r.kind === 'workspace-io' && (r.command as any).operation.action === 'read'), false);
    mode = 'remote';
    assert.equal((await d.workbench.call('read', input) as any).text, 'Shared source');
    const before = reads;
    await assert.rejects(d.workbench.call('push', { workspaceId: d.current().id }), /action was not sent/);
    assert.equal(reads, before, 'mutation control cannot be bypassed by the local route');
    mode = 'delay';
    const pending = assert.rejects(d.workbench.call('read', input), /connection changed/);
    await until(() => !!release);
    f.switchComputer(); await until(() => d.current()?.id !== input.workspaceId);
    release!(); await pending;
  } finally { await f.close(); }
});

test('Git status updates the sidebar branch through local and relay reads without changing another repository', async () => {
  for (const local of [false, true]) {
    const f = await fixture(true);
    try {
      let branch = 'feature/checkout';
      const d = f.desktop('owner', local ? async (_computer, command) => command.operation.action === 'changes'
        ? { result: { branch, head: 'fixture', files: [] } } : undefined : undefined);
      await until(() => !!d.current() && !d.current().historyLoading);
      const workspaceId = d.current().id;
      assert.equal(d.current().branch, 'main');
      for (const next of ['feature/checkout', 'main', 'HEAD']) {
        branch = next; f.setGitBranch(next);
        await d.workbench.call('changes', { workspaceId });
        assert.equal(d.current().branch, next);
        assert.equal(d.workbench.snapshot.workspaces.find(item => item.repoId === 'unused')?.branch, 'main');
      }
      // A later worktree list must not restore the startup repository branch.
      const snapshots = () => d.events.filter(event => event.type === 'snapshot').length;
      const before = snapshots();
      f.workspaceUpdate({ workers: [], scope: { repoIds: ['repo'], revision: 1 } });
      await until(() => snapshots() > before);
      assert.equal(d.current().branch, 'HEAD');
      assert.equal(f.requests.some(r => r.kind === 'workspace-io' && (r.command as any).operation.action === 'changes'), !local);
    } finally { await f.close(); }
  }
});

test('file reads retry a lost response once with a fresh ID, but preserve persistent and ordinary errors', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const original = d.client.request.bind(d.client);
    let mode = 'recover';
    const ids: string[] = [];
    d.client.request = async input => {
      if (input.kind === 'workspace-io' && input.command.operation.action === 'read') {
        ids.push(input.id);
        if (mode === 'ordinary') throw new Error('File is unavailable');
        if (mode === 'persistent' || ids.length === 1) throw new RoomRequestTimeoutError(input);
      }
      return original(input);
    };
    const read = () => d.workbench.call('read', { workspaceId: d.current().id, path: 'file.txt' });
    assert.equal((await read() as any).text, 'Shared source');
    assert.equal(ids.length, 2); assert.notEqual(ids[0], ids[1]);
    assert.equal(d.events.some(event => event.type === 'hostError'), false);
    mode = 'persistent'; ids.length = 0;
    await assert.rejects(read(), /Could not load file preview/);
    assert.equal(ids.length, 2, 'persistent failures are bounded to one retry');
    mode = 'ordinary'; ids.length = 0;
    await assert.rejects(read(), /File is unavailable/);
    assert.equal(ids.length, 1, 'ordinary errors are not retried');
  } finally { await f.close(); }
});

test('a timed-out mutation is never replayed', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const original = d.client.request.bind(d.client);
    let attempts = 0;
    d.client.request = async input => {
      if (input.kind === 'workspace-io' && input.command.operation.action === 'push') {
        attempts++;
        throw new RoomRequestTimeoutError(input);
      }
      return original(input);
    };
    await assert.rejects(d.workbench.call('push', { workspaceId: d.current().id }), /has not confirmed Git push/);
    assert.equal(attempts, 1);
  } finally { await f.close(); }
});

test('read retries cannot cross a computer change, disconnect, incompatibility or closed workbench', async () => {
  for (const change of ['computer', 'disconnect', 'compatibility', 'close'] as const) {
    const f = await fixture(true);
    try {
      const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
      const original = d.client.request.bind(d.client);
      let attempts = 0, release: (() => void) | undefined;
      d.client.request = async input => {
        if (input.kind === 'workspace-io' && input.command.operation.action === 'read') {
          attempts++;
          await new Promise<void>(resolve => { release = resolve; });
          throw new RoomRequestTimeoutError(input);
        }
        return original(input);
      };
      const pending = assert.rejects(d.workbench.call('read', { workspaceId: d.current().id, path: 'file.txt' }), /Could not load file preview/);
      await until(() => !!release);
      if (change === 'computer') {
        f.switchComputer(); await until(() => d.client.presence?.computer?.id === 'host-two');
      } else if (change === 'disconnect') {
        f.daemonOffline(); await until(() => !d.client.presence?.daemonConnected);
      } else if (change === 'compatibility') d.setWorkReady(false);
      else d.workbench.close();
      release!(); await pending;
      assert.equal(attempts, 1, change);
    } finally { await f.close(); }
  }
});

test('image previews are read-only requests gated by the paired computer capability', async () => {
  for (const supported of [false, true]) {
    const f = await fixture(true, supported);
    try {
      const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
      assert.equal(d.current().imagePreviewsAvailable, supported);
      assert.equal(d.current().canSend, false, 'the fixture remains an observer');
      const preview = d.workbench.call('imagePreview', { workspaceId: d.current().id, path: 'photo.png' });
      if (supported) {
        assert.deepEqual(await preview, { path: 'photo.png', dataUrl: 'data:image/png;base64,fixture' });
        assert.ok(f.requests.some(r => r.kind === 'workspace-io' && (r.command as any).operation.format === 'image' && (r.command as any).operation.action === 'read'));
      } else {
        await assert.rejects(preview, /update on your paired computer/);
        assert.equal(f.requests.some(r => r.kind === 'workspace-io' && (r.command as any).operation.format === 'image'), false);
      }
    } finally { await f.close(); }
  }
});

test('initial history loads visibly but refreshing saved history keeps the composer available', async () => {
  const f = await fixture(true);
  try {
    let release: (() => void) | undefined;
    f.holdHistory(value => { release = value; });
    const d = f.desktop();
    await until(() => !!release);
    assert.equal(d.current().historyLoading, true);
    assert.equal(d.current().canSend, false);
    release!();
    await until(() => !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.refresh();
    await until(() => !(d.workbench as any).listing && !(d.workbench as any).entries.get(d.current().id).loading);
    release = undefined;
    f.holdHistory(value => { release = value; });
    const refreshing = d.workbench.call('chooseRepository');
    await until(() => !!release);
    assert.equal(d.current().historyLoading, false);
    assert.equal(d.current().composerNotice, undefined);
    assert.equal(d.current().canSend, true);
    assert.equal(d.current().messages.at(-1)?.text, 'Saved answer from mobile');
    release!(); await refreshing;
    assert.equal(d.current().canSend, true);
  } finally { await f.close(); }
});

test('overlapping workspace updates cannot keep superseding a slow account check', async () => {
  const f = await fixture(true);
  const held: (() => void)[] = [];
  try {
    f.onAccountRoutes(finish => finish());
    const d = f.desktop();
    await until(() => !!d.current()?.messages.length && !d.current().exclusiveAccount);
    f.automaticControl(); await until(() => !!d.current().canSend);
    f.onAccountRoutes(finish => held.push(finish));
    preloadWorkers(f, 1);
    f.workspaceUpdate({ workers: f.workers });
    await until(() => held.length === 1);
    f.workers[0].resume = 'new-session';
    f.workspaceUpdate({ workers: f.workers });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(held.length, 1, 'a second sidebar push should share the pending read');
    held.shift()!();
    await until(() => held.length === 1);
    assert.equal(d.workbench.snapshot.workspaces.find(w => w.workerId)?.exclusiveAccount?.state, 'checking');
    held.shift()!();
    await until(() => d.workbench.snapshot.workspaces.some(w => w.workerId && !w.exclusiveAccount));
    assert.equal(d.current().canSend, true);
  } finally { await f.close(); }
});

test('switching back to an ordinary workspace keeps the outbox available only with control', async () => {
  const f = await fixture(true, false, undefined, false, true);
  const held: (() => void)[] = [];
  try {
    f.onAccountRoutes(finish => finish());
    const d = f.desktop();
    const other = () => d.workbench.snapshot.workspaces.find(w => w.repoId === 'unused')!;
    await until(() => !!d.current()?.messages.length && !d.current().exclusiveAccount);
    f.automaticControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('activate', { workspaceId: other().id });
    await until(() => other().exclusiveAccount?.state === 'ready');
    f.onAccountRoutes(finish => held.push(finish));
    const workspaceId = d.current().id;
    await d.workbench.call('activate', { workspaceId });
    await until(() => held.length === 1);
    assert.equal(d.current().exclusiveAccount, undefined);
    assert.equal(d.current().canQueue, true);
    f.yieldControl(); await until(() => !d.current().canQueue);
    assert.equal(d.current().exclusiveAccount, undefined);
    await assert.rejects(d.workbench.call('send', { workspaceId, text: 'Observer draft' }));
    held.shift()!();
    f.automaticControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('activate', { workspaceId: other().id });
    await until(() => held.length === 1);
    assert.equal(other().exclusiveAccount?.state, 'checking');
    assert.equal(other().canQueue, false);
    await assert.rejects(d.workbench.call('send', { workspaceId: other().id, text: 'Protected draft' }), /Verify/);
    held.shift()!();
    await until(() => other().exclusiveAccount?.state === 'ready');
    assert.equal(f.requests.some(request => request.kind === 'code'), false);
  } finally { await f.close(); }
});

test('activation rechecks Main and Worker while another repository is waiting to retry', async t => {
  const f = await fixture(true, false, undefined, false, true);
  preloadWorkers(f, 1);
  const workerId = f.workers[0].workerId;
  f.workers[0].repoId = 'unused';
  const held: (() => void)[] = [];
  try {
    f.onAccountRoutes(finish => finish());
    const { workbench, current } = f.desktop();
    await until(() => !!current()?.messages.length && !current().exclusiveAccount);
    f.automaticControl(); await until(() => !!current().canSend);
    const otherId = current().id;
    const find = (id: string) => workbench.snapshot.workspaces.find(workspace => workspace.id === id)!;
    const mainId = workbench.snapshot.workspaces.find(workspace => workspace.repoId === 'unused' && !workspace.workerId)!.id;
    const workerWorkspaceId = workbench.snapshot.workspaces.find(workspace => workspace.workerId === workerId)!.id;
    await workbench.call('activate', { workspaceId: mainId });
    await until(() => find(mainId).canSend === true && find(workerWorkspaceId).exclusiveAccount?.state === 'ready');

    t.mock.timers.enable({ apis: ['setTimeout'] });
    f.onAccountRoutes(finish => finish('unknown'));
    workbench.invalidateModelCatalogs();
    await until(() => find(otherId).exclusiveAccount?.state === 'repository-unknown');
    const before = f.requests.length;
    const scopes = () => f.requests.slice(before).filter(request => request.kind === 'provider-accounts')
      .map(request => (request.command as { workspaces: unknown }).workspaces);
    f.onAccountRoutes(finish => held.push(() => finish('unknown')));
    const expected: { repoId: string; workerId?: string }[][] = [];
    const checkActivation = async (workspaceId: string, scope: { repoId: string; workerId?: string }) => {
      await workbench.call('activate', { workspaceId });
      assert.equal(find(workspaceId).exclusiveAccount?.state, 'checking');
      assert.equal(find(workspaceId).canSend, false);
      t.mock.timers.tick(32);
      await until(() => held.length === 1, 100);
      expected.push([scope]);
      assert.deepEqual(scopes(), expected);
      await assert.rejects(workbench.call('send', { workspaceId, text: 'Protected draft' }), /Verify/);
      assert.equal(find(otherId).exclusiveAccount?.state, 'repository-unknown');
    };
    await checkActivation(workerWorkspaceId, { repoId: 'unused', workerId });
    held.shift()!();
    await until(() => find(workerWorkspaceId).canSend === true);
    await checkActivation(mainId, { repoId: 'unused' });
    t.mock.timers.tick(1935);
    await new Promise(resolve => fixtureTimeout(resolve, 10));
    assert.deepEqual(scopes(), expected, 'activation does not accelerate the background retry');
    t.mock.timers.tick(1);
    assert.deepEqual(scopes(), expected, 'the retry waits for the active read to settle');
    held.shift()!();
    await until(() => find(mainId).canSend === true);
    t.mock.timers.tick(1);
    await until(() => held.length === 1);
    assert.deepEqual(scopes(), [...expected, [{ repoId: 'repo' }]], 'the unknown route is retried at its original deadline');
    await assert.rejects(workbench.call('send', { workspaceId: otherId, text: 'Unknown route draft' }), /permissions/);
    assert.equal(f.requests.some(request => request.kind === 'code'), false);
  } finally { await f.close(); }
});

test('a failed route read keeps ordinary drafts local until automatic recovery', async () => {
  const f = await fixture(true, false, undefined, false, true);
  try {
    f.onAccountRoutes(finish => finish());
    const d = f.desktop();
    await until(() => !!d.current()?.messages.length && !d.current().exclusiveAccount);
    f.automaticControl();
    await until(() => !!d.current()?.canSend);
    const restricted = () => d.workbench.snapshot.workspaces.find(w => w.repoId === 'unused')!;
    const original = d.current().id;
    await d.workbench.call('activate', { workspaceId: restricted().id });
    await until(() => restricted().exclusiveAccount?.state === 'ready');
    await d.workbench.call('activate', { workspaceId: original });
    await until(() => !!d.current().canSend);
    let failures = 0;
    f.onAccountRoutes((finish, fail) => failures++ < 2 ? fail() : finish());
    f.daemonOffline();
    await until(() => !d.workbench.snapshot.workReady);
    f.daemonOnline();
    await until(() => restricted().exclusiveAccount?.state === 'unavailable');
    assert.equal(restricted().composerNotice, 'Retrying connection to your computer…');
    assert.equal(restricted().canQueue, false);
    assert.match(restricted().exclusiveAccountDisplay?.label ?? '', /\(unverified\)$/);
    assert.equal(d.current().exclusiveAccountDisplay, undefined);
    assert.equal(d.current().exclusiveAccount, undefined);
    assert.equal(d.current().canQueue, true);
    assert.equal(d.current().canSend, false);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Save until online' });
    const sent = () => f.requests.filter(request => request.kind === 'code');
    assert.equal(sent().length, 0);
    await until(() => sent().length === 1, 600);
    // The waiting message goes first; the other conversations recover with the full read.
    await until(() => restricted().exclusiveAccount?.state === 'ready', 600);
    assert.equal(restricted().exclusiveAccountDisplay, undefined);
  } finally { await f.close(); }
});

for (const outcome of ['controller', 'lock', 'account'] as const) {
  test(`Send while retry footer is visible saves locally and respects ${outcome} changes`, async () => {
    const f = await fixture(true, false, undefined, false, true);
    const store = new MemoryDeliveryStore();
    const identity = JSON.stringify(['owner', 'host-one']);
    const sent = () => f.requests.filter(request => request.kind === 'code');
    try {
      f.onAccountRoutes(finish => finish());
      const d = f.desktop('owner', undefined, undefined, store);
      await until(() => !!d.current()?.messages.length && !d.current().exclusiveAccount);
      f.automaticControl('desktop'); await until(() => !!d.current().canSend);
      const workspaceId = d.current().id;
      const other = () => d.workbench.snapshot.workspaces.find(workspace => workspace.repoId === 'unused')!;
      await d.workbench.call('activate', { workspaceId: other().id });
      await until(() => other().exclusiveAccount?.state === 'ready');

      // The active repository sees a newer account revision. The full read then
      // fails, leaving the previously verified ordinary conversation unavailable.
      let failFull: (() => void) | undefined;
      const reads: Array<(conflict?: boolean, revision?: number) => void> = [];
      f.onAccountRoutes((finish, fail) => {
        const { workspaces } = f.requests.at(-1)!.command as { workspaces: Array<{ repoId: string }> };
        if (workspaces.length > 1 && !failFull) failFull = fail;
        else if (workspaces.length === 1 && workspaces[0].repoId === 'unused') finish(false, 2);
        else reads.push(finish);
      });
      f.daemonOffline(); await until(() => d.workbench.snapshot.workReady === false);
      f.automaticControl('desktop');
      await until(() => !!failFull && other().exclusiveAccount?.state === 'ready');
      failFull!();
      await until(() => d.current().composerNotice === 'Retrying connection to your computer…');
      await d.workbench.call('activate', { workspaceId });
      assert.equal(d.workbench.snapshot.workReady, true);
      assert.equal(d.current().composerNotice, 'Retrying connection to your computer…');
      assert.equal(d.current().canSend, false);
      assert.equal(d.current().canQueue, true);

      await d.workbench.call('send', { workspaceId, text: 'Keep this on the original computer' });
      const [saved] = await store.list(identity);
      assert.ok(saved && !isShellDelivery(saved) && saved.waitForReconnect && saved.unsent);
      assert.equal(d.current().composerNotice, 'Queued on this device · waiting to reconnect');
      await until(() => reads.length > 0);
      assert.equal(sent().length, 0);
      if (outcome === 'account') {
        f.onAccountRoutes(finish => finish(false, 2));
        d.setAccount('another');
        reads.splice(0).forEach(finish => finish(false, 2));
        await until(() => !!d.current()?.canSend && d.current().id !== workspaceId);
        assert.deepEqual(await store.list(identity), [saved]);
        assert.equal(sent().length, 0);
      } else {
        f.automaticControl('phone');
        await until(() => d.client.presence?.controllerId === 'phone');
        f.onAccountRoutes(finish => finish(outcome === 'lock', 2));
        reads.splice(0).forEach(finish => finish(outcome === 'lock', 2));
        if (outcome === 'lock') {
          await until(() => d.current().exclusiveAccount?.state === 'conflict');
          f.automaticControl('desktop');
          await until(() => d.current().queue.some(prompt => prompt.delivery?.retryable));
          assert.equal(sent().length, 0);
        } else {
          await until(() => d.current().composerNotice === 'Queued on this device · use this device to send');
          assert.equal(sent().length, 0);
          f.automaticControl('desktop');
          await until(() => sent().length === 1);
          assert.equal(sent()[0].id, saved.request.id);
        }
      }
    } finally { await f.close(); }
  });
}

test('ordinary drafts survive repeated reconnect checks and only dispatch after verification', async () => {
  for (const conflict of [false, true]) {
    const f = await fixture(true, false, undefined, false, true, { ...config, codeProvider: 'codex' });
    const held: ((conflict?: boolean) => void)[] = [];
    try {
      f.onAccountRoutes(finish => finish());
      const d = f.desktop();
      await until(() => !!d.current()?.messages.length && !d.current().exclusiveAccount);
      f.automaticControl(); await until(() => !!d.current().canSend);
      f.setImageUploadsAvailable();
      f.onAccountRoutes(finish => held.push(finish));
      const reconnect = async () => {
        f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
        assert.equal(d.current().canQueue, true);
        f.daemonOnline(); await until(() => held.length === 2);
        assert.equal(d.current().exclusiveAccount, undefined);
        assert.equal(d.current().canQueue, true);
        assert.equal(d.current().canSend, false);
        const replies = held.splice(0);
        return (conflicting?: boolean) => replies.forEach(reply => reply(conflicting));
      };
      const stale = await reconnect();
      assert.equal(d.current().composerNotice, undefined);
      const text = 'Check both screenshots';
      const images = ['first.png', 'second.png'].map(name => ({ name, mediaType: 'image/png', dataBase64: 'aGVsbG8=' }));
      await d.workbench.call('send', { workspaceId: d.current().id, text, images });
      const latest = await reconnect();
      assert.equal(d.current().composerNotice, 'Queued on this device · waiting to reconnect');
      stale();
      await new Promise(resolve => setTimeout(resolve, 100));
      const sent = () => f.requests.filter(request => request.kind === 'code');
      assert.equal(sent().length, 0);
      assert.equal(f.requests.some(request => request.kind === 'file-upload'), false);
      latest(conflict);
      if (conflict) {
        await until(() => d.current().queue.some(m => m.text === text && m.imageCount === 2 && !!m.delivery?.retryable));
        assert.equal(d.current().exclusiveAccount?.state, 'conflict');
        assert.equal(d.current().canQueue, false);
        assert.equal(sent().length, 0);
        assert.equal(f.requests.some(request => request.kind === 'file-upload'), false);
      } else {
        await until(() => sent().length > 0 && !!d.current().canSend);
        assert.equal(sent().length, 1);
        assert.equal((sent()[0].uploadedImages as unknown[]).length, 2);
      }
    } finally { await f.close(); }
  }
});

test('reconnect footer follows a durable save and waits for the matching live controller', async () => {
  const f = await fixture(true, false, undefined, false, true);
  const directory = await mkdtemp(join(tmpdir(), 'desktop-reconnect-outbox-'));
  const store = new FileDeliveryStore(directory, {
    available: async () => true, encrypt: async value => Buffer.from(value), decrypt: async value => value.toString(),
  });
  const identity = JSON.stringify(['owner', 'host-one']);
  let finishSaving: ((saved: boolean) => void) | undefined;
  const put = store.put.bind(store);
  store.put = async item => {
    if (!isShellDelivery(item) && item.unsent && !(await new Promise<boolean>(resolve => { finishSaving = resolve; })))
      throw new Error('Test save failed');
    await put(item);
  };
  const notice = 'Queued on this device · waiting to reconnect';
  const routes: (() => void)[] = [];
  const sent = () => f.requests.filter(request => request.kind === 'code');
  try {
    f.onAccountRoutes(finish => finish());
    let d = f.desktop('owner', undefined, undefined, store);
    await until(() => !!d.current()?.messages.length && !d.current().exclusiveAccount);
    f.automaticControl('desktop'); await until(() => !!d.current().canSend);
    f.onAccountRoutes(finish => routes.push(finish));
    f.daemonOffline(); await until(() => d.current().canQueue === true);
    const input = { workspaceId: d.current().id, text: 'Continue after reconnect' };

    const failed = assert.rejects(d.workbench.call('send', input), /Your draft is kept/);
    await until(() => !!finishSaving);
    assert.notEqual(d.current().composerNotice, notice);
    finishSaving!(false); finishSaving = undefined;
    await failed;
    assert.deepEqual(await store.list(identity), []);
    assert.notEqual(d.current().composerNotice, notice);

    const saved = d.workbench.call('send', input);
    await until(() => !!finishSaving);
    assert.notEqual(d.current().composerNotice, notice);
    finishSaving!(true);
    await saved;
    assert.equal(d.current().composerNotice, notice);
    const [pending] = await store.list(identity);
    assert.ok(pending && !isShellDelivery(pending) && pending.unsent && pending.waitForReconnect);

    d.workbench.close(); d.client.close();
    d = f.desktop('owner', undefined, undefined, store);
    await until(() => d.current()?.queue.some(prompt => prompt.id === pending.request.id) === true);
    f.automaticControl('desktop', false);
    await until(() => d.workbench.snapshot.workReady === true && routes.length >= 2);
    f.onAccountRoutes(finish => finish());
    routes.splice(0).forEach(finish => finish());
    await until(() => d.current().composerNotice?.includes('connection update') === true);
    assert.equal(sent().length, 0);
    f.automaticControl('phone');
    await until(() => d.current().composerNotice?.includes('use this device to send') === true);
    assert.equal(sent().length, 0);
    f.automaticControl('desktop');
    await until(() => sent().length === 1 && d.current().queue.every(prompt => !prompt.delivery));
    assert.equal(sent()[0].id, pending.request.id);
    assert.notEqual(d.current().composerNotice, notice);
    assert.deepEqual(await store.list(identity), []);
  } finally { await f.close(); await rm(directory, { recursive: true, force: true }); }
});

for (const legacy of [false, true]) {
  test(`saved image transfer waits through a control handoff (${legacy ? 'older outbox' : 'reconnect outbox'})`, async () => {
    const f = await fixture(true, false, undefined, false, true);
    const store = new MemoryDeliveryStore();
    const identity = JSON.stringify(['owner', 'host-one']);
    const sent = () => f.requests.filter(request => request.kind === 'code');
    try {
      const original = f.desktop('owner', undefined, undefined, store);
      await until(() => !!original.current()?.messages.length);
      f.setImageUploadsAvailable();
      f.automaticControl('desktop'); await until(() => original.current().canSend === true);
      f.daemonOffline(); await until(() => original.current().canQueue === true);
      await original.workbench.call('send', { workspaceId: original.current().id, text: 'Keep the screenshot',
        images: [{ name: 'saved.png', mediaType: 'image/png', dataBase64: 'aGVsbG8=' }] });
      const [record] = await store.list(identity);
      assert.ok(record && !isShellDelivery(record) && record.unsent && record.waitForReconnect);
      original.workbench.close(); original.client.close();
      if (legacy) await store.put({ ...record, waitForReconnect: undefined });

      let acknowledgeStart: (() => void) | undefined;
      let fileId: string | undefined;
      const actions: string[] = [];
      f.onFileUpload((envelope, reply) => {
        const { command } = envelope.request as { command: { action: string; fileId: string } };
        assert.equal(envelope.claimAttention, false);
        assert.equal(envelope.revision, 1);
        assert.equal(envelope.computerId, 'host-one');
        actions.push(command.action);
        const acknowledge = () => reply({ kind: 'file-upload', receipt: { fileId: command.fileId,
          offset: command.action === 'start' ? 0 : 5, ready: command.action === 'finish' } });
        if (!fileId) { fileId = command.fileId; acknowledgeStart = acknowledge; return; }
        assert.equal(command.fileId, fileId, 'resume the same upload');
        acknowledge();
      });
      const d = f.desktop('owner', undefined, undefined, store);
      d.connection.uploadLocalAttachment = async () => assert.fail('a saved attachment must use the guarded relay');
      await until(() => d.current()?.queue.some(prompt => prompt.id === record.request.id) === true);
      f.automaticControl('desktop'); await until(() => !!acknowledgeStart);
      f.automaticControl('phone'); await until(() => d.client.presence?.controllerId === 'phone');
      acknowledgeStart!();
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.deepEqual(actions, ['start']);
      assert.equal(sent().length, 0);
      assert.equal((await store.list(identity))[0]?.request.id, record.request.id);
      f.automaticControl('desktop');
      await until(() => sent().length === 1 && !d.current().queue.some(prompt => prompt.delivery));
      assert.deepEqual(actions, ['start', 'start', 'chunk', 'finish']);
      assert.equal(sent()[0].id, record.request.id);
      assert.deepEqual(sent()[0].uploadedImages, [fileId]);
      assert.deepEqual(await store.list(identity), []);
    } finally { await f.close(); }
  });
}

test('a stream of changes is pushed a few times a second, not once per change', async () => {
  const f = await fixture();
  try {
    const d = f.desktop();
    await until(() => !!d.current() && !d.current().historyLoading);
    const pushes = () => d.events.filter(event => event.type === 'snapshot').length;
    const publish = () => (d.workbench as unknown as { publish(): void }).publish();
    const before = pushes(), started = performance.now();
    for (let change = 0; change < 100; change++) { publish(); await new Promise(resolve => fixtureTimeout(resolve, 10)); }
    const elapsed = performance.now() - started, sent = pushes() - before;
    assert.ok(sent > 0 && sent <= elapsed / 150 + 2, `${sent} pushes in ${Math.round(elapsed)} ms`);
  } finally { await f.close(); }
});

test('Desktop snapshots hide a generated notice before and after its linked report arrives', async () => {
  const f = await fixture(true);
  try {
    const handoffId = uuidv7(), continuationId = uuidv7(), reportId = uuidv7();
    const prompt = `Another agent replied: "Build review", request ${handoffId}.`;
    f.runs.set(continuationId, { requestId: continuationId, prompt, terminated: true,
      agentHandoff: { sender: 'Lucidity', message: prompt, continuationOf: handoffId },
      frames: [{ type: 'done', seq: 1, text: 'Coordinator response' }] });
    const d = f.desktop();
    const texts = () => d.current()?.messages.map(message => message.text) ?? [];
    await until(() => texts().includes('Coordinator response'));
    assert.ok(!texts().includes(prompt));
    f.runs.set(reportId, { requestId: reportId, prompt: '', terminated: true, linkedCompletion: { handoffId },
      frames: [{ type: 'done', seq: 1, text: 'Build review · Reply received\n\nWorker response' }] });
    await d.workbench.call('activate', { workspaceId: d.current().id });
    await until(() => texts().includes('Build review · Reply received\n\nWorker response'));
    assert.ok(texts().includes('Coordinator response'));
    assert.ok(!texts().includes(prompt));
    assert.equal(f.runs.get(continuationId)?.prompt, prompt);
    assert.deepEqual(d.current().queue, []);
  } finally { await f.close(); }
});

test('an unknown ordinary route keeps saved messages and linked continuations queued until verified with control', async () => {
  const f = await fixture(true, false, undefined, false, true);
  const store = new MemoryDeliveryStore();
  try {
    f.onAccountRoutes(finish => finish());
    const d = f.desktop('owner', undefined, undefined, store);
    await until(() => !!d.current()?.messages.length && !d.current().exclusiveAccount);
    f.automaticControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    const linkedId = uuidv7();
    const agentHandoff = { sender: 'Lucidity', message: 'Another agent replied', continuationOf: uuidv7() };
    f.runs.set(linkedId, { requestId: linkedId, prompt: 'Linked continuation', agentHandoff, terminated: false,
      frames: [{ type: 'queue_state', state: 'queued', seq: 1, requestId: linkedId }] });
    await d.workbench.call('activate', { workspaceId });
    await until(() => d.current().queue.some(prompt => prompt.id === linkedId));
    await until(() => !d.current().exclusiveAccount && !!d.current().canSend);

    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    await d.workbench.call('send', { workspaceId, text: 'Saved while offline' });
    const first = d.current().queue.find(prompt => prompt.text === 'Saved while offline')!.id;
    let reads = 0;
    const waiting: (() => void)[] = [];
    f.onAccountRoutes(finish => {
      if (++reads === 1) finish('unknown');
      else waiting.push(() => finish());
    });
    const complete = () => waiting.splice(0).forEach(reply => reply());
    const unidentified = 'Waiting for Fixture host to identify this repository';
    f.daemonOnline();
    await until(() => d.current().queue.some(prompt => prompt.id === first && prompt.delivery?.label === unidentified));
    assert.equal(d.current().exclusiveAccount, undefined);
    assert.equal(d.current().canQueue, true);
    assert.equal(d.current().canSend, false);
    await d.workbench.call('send', { workspaceId, text: 'Saved while checking' });
    const second = d.current().queue.find(prompt => prompt.text === 'Saved while checking')!.id;
    assert.deepEqual(d.current().queue.find(prompt => prompt.id === linkedId)?.agentHandoff, agentHandoff);
    assert.equal(d.current().queue.some(prompt => prompt.delivery?.retryable), false);
    assert.deepEqual((await store.list(JSON.stringify(['owner', 'host-one']))).map(row => row.request.id), [first, second]);
    const sent = () => f.requests.filter(request => request.kind === 'code');
    assert.equal(sent().length, 0);

    f.yieldControl(); await until(() => !!d.client.presence?.readOnly);
    // The background retry asks again after its backoff; answer it when it does.
    const answering = setInterval(complete, 20);
    try { await until(() => !d.current().queue.some(prompt => prompt.delivery?.label === unidentified), 600); }
    finally { clearInterval(answering); }
    assert.equal(sent().length, 0);
    f.automaticControl('desktop');
    await until(() => sent().length === 2 && d.current().queue.every(prompt => !prompt.delivery));
    assert.deepEqual(sent().map(row => [row.id, row.prompt, row.afterRequestId]), [
      [first, 'Saved while offline', linkedId], [second, 'Saved while checking', first],
    ]);
    assert.deepEqual(d.current().queue.find(prompt => prompt.id === linkedId)?.agentHandoff, agentHandoff);
  } finally { await f.close(); }
});

for (const receipt of ['missing', 'accepted'] as const) test(`retrying a legacy account failure requires consent and checks the ${receipt} receipt`, async () => {
  const f = await fixture(true, false, undefined, false, true);
  const store = new MemoryDeliveryStore();
  const identity = JSON.stringify(['owner', 'host-one']);
  try {
    f.onAccountRoutes(finish => finish());
    const first = f.desktop('owner', undefined, undefined, store);
    await until(() => !!first.current()?.messages.length && !first.current().exclusiveAccount);
    f.automaticControl(); await until(() => !!first.current().canSend);
    const workspaceId = first.current().id;
    f.daemonOffline(); await until(() => !first.workbench.snapshot.workReady);
    await first.workbench.call('send', { workspaceId, text: 'Saved message from the earlier build' });
    const [record] = await store.list(identity);
    assert.ok(record && !isShellDelivery(record));
    const { waitForReconnect: _guard, ...saved } = record;
    const id = saved.request.id;
    first.workbench.close(); first.client.close();
    await store.put({ ...saved, error: 'Check the required Codex account before sending. Your message is saved here.' });
    f.onAccountRoutes(finish => finish(true));
    const d = f.desktop('owner', undefined, undefined, store);
    const delivery = () => d.current()?.queue.find(prompt => prompt.delivery?.id === id)?.delivery;
    const sent = () => f.requests.filter(request => request.kind === 'code');
    const lookups = () => f.requests.filter(request => {
      const command = request.command as { action?: string; requestId?: string } | undefined;
      return request.kind === 'workspaces' && command?.action === 'delivery-status' && command.requestId === id;
    });
    await until(() => d.current()?.exclusiveAccount?.state === 'conflict' && !!delivery()?.retryable);
    d.setWorkReady(false);
    f.onAccountRoutes(finish => finish());
    d.setWorkReady(true);
    await until(() => d.workbench.snapshot.workReady === true && !d.current().exclusiveAccount);
    await assert.rejects(d.workbench.call('retryDelivery', { workspaceId, id }), /connection changed/i);

    f.automaticControl();
    await until(() => !!d.current().writable && !d.current().exclusiveAccount);
    // Allow several outbox retry intervals after regaining control.
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.equal(lookups().length, 0);
    assert.equal(sent().length, 0);
    assert.equal(delivery()?.retryable, true);
    assert.equal(delivery()?.label, 'Review this saved message before trying again.');
    assert.deepEqual(await store.list(identity), [{ ...saved, error: 'Check the required Codex account before sending. Your message is saved here.' }]);

    let release: (() => void) | undefined;
    f.onDeliveryCheck(finish => { release = () => finish(receipt); });
    const retry = d.workbench.call('retryDelivery', { workspaceId, id });
    await until(() => !!release);
    assert.equal(lookups().length, 1);
    assert.equal(sent().length, 0);
    release!();
    await retry;
    await until(() => !delivery());
    assert.deepEqual(sent().map(request => [request.id, request.prompt]), receipt === 'missing'
      ? [[id, saved.request.prompt]] : []);
    assert.deepEqual(await store.list(identity), []);
  } finally { await f.close(); }
});

test('loaded conversations stay sendable while reconnect history is slow or fails', async () => {
  for (const interruption of ['daemon', 'compatibility', 'socket'] as const) {
    const f = await fixture(true);
    try {
      const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
      f.automaticControl(); await until(() => !!d.current().canSend);
      await d.workbench.refresh();
      let release: ((error?: string) => void) | undefined;
      f.onHistory((_command, finish) => { release = finish; });
      if (interruption === 'daemon') f.daemonOffline();
      else if (interruption === 'compatibility') d.setWorkReady(false);
      else d.client.close();
      await until(() => !d.workbench.snapshot.workReady);
      assert.equal(d.current().canSend, false, 'offline clients still cannot send');
      assert.equal(d.current().messages.at(-1)?.text, 'Saved answer from mobile');
      if (interruption === 'daemon') f.daemonOnline();
      else if (interruption === 'compatibility') d.setWorkReady(true);
      else {
        d.client.start(); await until(() => d.client.connected && !!d.client.presence);
        f.automaticControl();
      }
      await until(() => !!release && d.client.presence?.readOnly === false);
      assert.equal(d.current().historyLoading, false);
      assert.equal(d.current().composerNotice, undefined);
      assert.equal(d.current().canSend, true);
      const text = `Continue after ${interruption}`;
      await d.workbench.call('send', { workspaceId: d.current().id, text });
      assert.equal(f.requests.filter(request => request.kind === 'code' && request.prompt === text).length, 1);
      f.onHistory((_command, finish) => finish('History unavailable'));
      release!('History unavailable');
      await until(() => !(d.workbench as any).listing);
      assert.equal(d.current().canSend, true);
      assert.equal(d.current().composerNotice, undefined);
      assert.equal(d.current().messages.some(message => message.text === 'Saved answer from mobile'), true);
    } finally { await f.close(); }
  }
});

test('loaded history reaches the renderer before optional settings finish loading', async () => {
  const f = await fixture(true);
  let releaseHistory: (() => void) | undefined, releaseSettings: (() => void) | undefined;
  try {
    f.holdHistory(finish => { releaseHistory = finish; });
    f.holdModelPreferences(finish => { releaseSettings = finish; });
    const d = f.desktop(); await until(() => !!releaseHistory);
    f.automaticControl(); await until(() => d.client.presence?.readOnly === false);
    await until(() => d.events.some(event => event.type === 'snapshot' && event.snapshot.workspaces[0]?.historyLoading));
    assert.equal(d.current().canSend, false, 'the first saved transcript is still required');
    releaseHistory!(); await until(() => !!releaseSettings);
    await until(() => d.events.some(event => event.type === 'snapshot' && event.snapshot.workspaces[0]?.canSend));
    const view = d.events.filter((event): event is Extract<HostEvent, { type: 'snapshot' }> => event.type === 'snapshot').at(-1)!.snapshot.workspaces[0]!;
    assert.equal(view.messages.at(-1)?.text, 'Saved answer from mobile');
    assert.equal(view.historyLoading, false);
    assert.equal(view.composerNotice, undefined);
  } finally { releaseHistory?.(); releaseSettings?.(); await f.close(); }
});

test('taking control while optional history settings are pending retires the old background error', async () => {
  const f = await fixture(true);
  let releaseSettings: (() => void) | undefined;
  try {
    f.holdModelPreferences(finish => { releaseSettings = finish; });
    const d = f.desktop();
    await until(() => !!releaseSettings && !!d.current()?.messages.length);
    d.client.takeControl();
    await until(() => !!d.current().canSend);
    await d.workbench.refresh();
    assert.equal(d.current().messages.at(-1)?.text, 'Saved answer from mobile');
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);
  } finally { releaseSettings?.(); await f.close(); }
});

test('sending during reconnect still checks the saved conversation revision', async () => {
  const f = await fixture(true, false, undefined, false, true);
  let release: (() => void) | undefined;
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    f.automaticControl(); await until(() => !!d.current().canSend);
    await d.workbench.refresh();
    f.holdHistory(finish => { release = finish; });
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    f.daemonOnline(); await until(() => !!release);
    f.resetConversation('reset-on-phone');
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Keep this draft' });
    await until(() => !!d.current().messages.find(message => message.text === 'Keep this draft')?.delivery?.retryable);
    assert.equal([...f.runs.values()].some(run => run.prompt === 'Keep this draft'), false, 'a reset conversation must not receive a stale message');
    const message = d.current().messages.find(message => message.text === 'Keep this draft')!;
    assert.equal(message.text, 'Keep this draft');
    assert.match(message.delivery!.label, /conversation changed/);
  } finally { release?.(); await f.close(); }
});

const preloadId = (i: number) => `01900000-0000-7000-8000-${String(i).padStart(12, '0')}`;
function preloadWorkers(f: Awaited<ReturnType<typeof fixture>>, count = 4) {
  for (let i = 0; i < count; i++) f.workers.push({ workerId: preloadId(i), repoId: 'repo',
    title: `Saved conversation ${i}`, brief: '', workspaceId: `preload-${i}`, conversationId: `worker:preload-${i}`,
    state: 'ready', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
}
const historyRequests = (f: Awaited<ReturnType<typeof fixture>>) => f.requests
  .filter(r => r.kind === 'workspaces' && (r.command as any).action === 'history').map(r => r.command as any);

test('history preloads wait for focus, load only opened tabs two at a time, and share a clicked tab', async () => {
  const f = await fixture(true); preloadWorkers(f);
  const held = new Map<string, () => void>();
  f.onHistory((command, release) => held.set(command.workerId ?? 'main', release));
  try {
    const d = f.desktop();
    await until(() => held.has('main'));
    assert.equal(historyRequests(f).length, 1, 'focused conversation has priority');
    held.get('main')!();
    await until(() => held.has(preloadId(1)));
    assert.deepEqual(historyRequests(f).map(c => c.workerId), [undefined, preloadId(0), preloadId(1)]);
    const focused = d.workbench.snapshot.activeId;
    const target = d.workbench.snapshot.workspaces.find(w => w.workerId === preloadId(0))!;
    const clicked = d.workbench.call('activate', { workspaceId: target.id });
    assert.notEqual(d.workbench.snapshot.activeId, focused);
    held.get(preloadId(0))!(); await clicked;
    await until(() => held.has(preloadId(2)));
    assert.equal(historyRequests(f).filter(c => c.workerId === preloadId(0)).length, 1);
    held.get(preloadId(1))!();
    await until(() => held.has(preloadId(3)));
    held.get(preloadId(2))!(); held.get(preloadId(3))!();
    await until(() => (d.workbench as any).historyPreloads.size === 0);
    assert.equal(historyRequests(f).length, 5);
    assert.equal(historyRequests(f).some(c => c.repoId === 'unused' || c.before || c.open), false);
    assert.equal(d.workbench.snapshot.activeId, target.id, 'preloads never change selection');
    assert.equal(f.requests.some(r => r.kind === 'code'), false);
  } finally { await f.close(); }
});

test('history preloads wait for the restored focus when selection changes during startup', async () => {
  const f = await fixture(true); preloadWorkers(f);
  const held = new Map<string, () => void>();
  f.onHistory((command, release) => held.set(command.workerId ?? 'main', release));
  try {
    const d = f.desktop(); await until(() => held.has('main'));
    const target = d.workbench.snapshot.workspaces.find(w => w.workerId === preloadId(3))!;
    const restoring = d.workbench.call('activate', { workspaceId: target.id });
    await until(() => held.has(preloadId(3)));
    held.get('main')!();
    await until(() => !(d.workbench as any).listing);
    assert.equal((d.workbench as any).historyPreloads.size, 0, 'background reads wait for the restored focused conversation');
    held.get(preloadId(3))!(); await restoring;
    await until(() => held.has(preloadId(1)));
    f.onHistory((_command, release) => release());
    held.get(preloadId(0))!(); held.get(preloadId(1))!();
    await until(() => (d.workbench as any).historyPreloads.size === 0);
    assert.equal(d.workbench.snapshot.activeId, target.id);
  } finally { await f.close(); }
});

test('history preload errors stay quiet and clicking retries without stalling the remaining tabs', async () => {
  const f = await fixture(true); preloadWorkers(f, 3);
  let fail = true;
  f.onHistory((command, release) => release(command.workerId === preloadId(0) && fail ? 'History unavailable' : undefined));
  try {
    const d = f.desktop();
    await until(() => historyRequests(f).some(c => c.workerId === preloadId(2)));
    await until(() => (d.workbench as any).historyPreloads.size === 0);
    assert.equal(d.events.some(e => e.type === 'hostError'), false);
    fail = false;
    const target = d.workbench.snapshot.workspaces.find(w => w.workerId === preloadId(0))!;
    await d.workbench.call('activate', { workspaceId: target.id });
    assert.equal(historyRequests(f).filter(c => c.workerId === preloadId(0)).length, 2);
    assert.equal(d.workbench.snapshot.workspaces.find(w => w.id === target.id)?.historyLoading, false);
  } finally { await f.close(); }
});

test('history preload queues stop on disconnect, close and computer changes', async () => {
  for (const interruption of ['offline', 'close', 'computer'] as const) {
    const f = await fixture(true); preloadWorkers(f);
    const held: Array<() => void> = [];
    f.onHistory((command, release) => command.workerId ? held.push(release) : release());
    try {
      const d = f.desktop();
      await until(() => held.length === 2);
      if (interruption === 'offline') { f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady); }
      else if (interruption === 'close') d.workbench.close();
      else {
        f.onHistory((_command, release) => release());
        const previousId = d.current().id;
        f.switchComputer(); await until(() => d.current()?.id !== previousId);
      }
      const count = historyRequests(f).length;
      for (const release of held) release();
      await until(() => (d.workbench as any).historyPreloads.size === 0);
      if (interruption !== 'computer') assert.equal(historyRequests(f).length, count);
      assert.equal(d.events.some(e => e.type === 'hostError'), false);
      if (interruption === 'offline') {
        f.onHistory((_command, release) => release()); f.daemonOnline();
        await until(() => historyRequests(f).some(c => c.workerId === preloadId(3)));
        await until(() => (d.workbench as any).historyPreloads.size === 0);
      }
    } finally { await f.close(); }
  }
});

test('reconnecting history ignores late preloads and loads focus before starting a fresh background batch', async () => {
  const f = await fixture(true); preloadWorkers(f);
  const held: Array<() => void> = [];
  let reconnecting = false, releaseFocus: (() => void) | undefined;
  f.onHistory((command, release) => {
    if (command.workerId) held.push(release);
    else if (reconnecting) releaseFocus = release;
    else release();
  });
  try {
    const d = f.desktop();
    await until(() => held.length === 2);
    const focusedId = d.workbench.snapshot.activeId;
    assert.equal(d.current().historyLoading, false, 'slow background reads do not keep focused history loading');
    assert.equal(d.current().messages.at(-1)?.text, 'Saved answer from mobile');
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    await until(() => (d.workbench as any).historyPreloads.size === 0);
    const obsolete = held.splice(0);
    reconnecting = true;
    f.daemonOnline(); await until(() => !!releaseFocus);
    const entries = [...(d.workbench as any).entries.values()] as Array<{ loaded: boolean; workspace: { workerId?: string } }>;
    assert.equal(entries.some(entry => entry.workspace.workerId && entry.loaded), false);
    assert.equal(held.length, 0, 'background work waits for the fresh focused history');
    releaseFocus!();
    await until(() => held.length === 2); // Both preload slots are reusable before either old reply arrives.
    for (const release of obsolete) release();
    await d.client.request({ id: uuidv7(), kind: 'repos' });
    assert.equal(entries.some(entry => entry.workspace.workerId && entry.loaded), false);
    assert.equal(d.current().historyLoading, false);
    f.onHistory((_command, release) => release());
    for (const release of held.splice(0)) release();
    await until(() => historyRequests(f).some(command => command.workerId === preloadId(3)));
    await until(() => (d.workbench as any).historyPreloads.size === 0);
    assert.equal(historyRequests(f).filter(command => command.workerId === preloadId(0)).length, 2);
    assert.equal(d.workbench.snapshot.activeId, focusedId);
    assert.equal(d.events.some(event => event.type === 'hostError'), false);
  } finally { await f.close(); }
});

test('reconnect recovers an inactive observer prompt without waiting for an obsolete history reply', async () => {
  for (const oldReply of ['none', 'snapshot', 'error'] as const) {
    const f = await fixture(true); preloadWorkers(f, 2);
    try {
      const d = f.desktop();
      const workerId = preloadId(0), siblingId = preloadId(1);
      const readsFor = (id: string) => historyRequests(f).filter(command => command.workerId === id);
      await until(() => readsFor(siblingId).length === 1 && !(d.workbench as any).listing &&
        (d.workbench as any).historyPreloads.size === 0);
      const focusedId = d.workbench.snapshot.activeId;
      const target = () => d.workbench.snapshot.workspaces.find(workspace => workspace.workerId === workerId)!;
      const requestId = uuidv7();
      const accepted = { type: 'accepted', requestId, seq: 1, scope: { kind: 'code', repoId: 'repo', workerId, mode: 'worktree' } };
      const terminal = { type: 'done', requestId, seq: 2, text: 'Saved fixture reply' };
      let releaseOld: ((error?: string) => void) | undefined;
      f.onHistory((command, release) => {
        if (command.workerId === workerId && !releaseOld) releaseOld = release;
        else release();
      });
      f.turnFrame(accepted);
      f.turnFrame(terminal);
      await until(() => !!releaseOld);
      assert.ok(target().messages.some(message => message.text === terminal.text && !message.live));
      assert.equal(target().messages.some(message => message.id === `${requestId}:user`), false);
      f.workerHistory.set(workerId, [{ requestId, prompt: 'Saved fixture prompt', frames: [accepted, terminal], terminated: true }]);

      f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
      f.daemonOnline();
      await until(() => readsFor(siblingId).length === 2);
      await until(() => target().messages.some(message => message.id === `${requestId}:user` &&
        message.text === 'Saved fixture prompt'));
      assert.equal(readsFor(workerId).length, 3, 'one fresh read recovers the prompt while the old reply is still withheld');
      if (oldReply !== 'none') {
        releaseOld!(oldReply === 'error' ? 'Old daemon disconnected' : undefined);
        // Wait for an ordered reply on the same socket before checking the projection.
        await d.client.request({ id: uuidv7(), kind: 'repos' });
      }
      assert.ok(target().messages.some(message => message.id === `${requestId}:user` &&
        message.text === 'Saved fixture prompt'));
      assert.ok(target().messages.some(message => message.text === terminal.text && !message.live));
      assert.equal(d.workbench.snapshot.activeId, focusedId);
      assert.equal(f.requests.some(request => request.kind === 'code'), false);
      assert.equal(d.events.some(event => event.type === 'hostError'), false);
    } finally { await f.close(); }
  }
});

test('reconnect refreshes previously loaded tabs while a pre-disconnect refresh has no reply', async () => {
  const f = await fixture(true); preloadWorkers(f, 1);
  const held: Array<() => void> = [];
  try {
    const d = f.desktop();
    await until(() => historyRequests(f).some(command => command.workerId === preloadId(0)));
    await until(() => (d.workbench as any).historyPreloads.size === 0 && !(d.workbench as any).listing);
    f.onHistory((_command, release) => held.push(release));
    const refreshing = d.workbench.refresh();
    await until(() => held.length === 1);
    const obsolete = held.shift()!;
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    f.daemonOnline(); await until(() => !!d.workbench.snapshot.workReady);
    await until(() => held.length === 1);
    await refreshing;
    assert.equal(historyRequests(f).filter(command => !command.workerId).length, 3, 'the old refresh cannot satisfy the new connection');
    held.shift()!();
    await until(() => held.length === 1);
    assert.equal(historyRequests(f).filter(command => command.workerId === preloadId(0)).length, 2, 'loaded background tabs also catch up');
    held.shift()!();
    await until(() => (d.workbench as any).historyPreloads.size === 0);
    obsolete();
    await d.client.request({ id: uuidv7(), kind: 'repos' });
    assert.equal(d.events.some(event => event.type === 'hostError'), false);
  } finally { for (const release of held) release(); await f.close(); }
});

test('a failed history read from the previous connection cannot abort reconnect catch-up', async () => {
  const f = await fixture(true);
  const held: Array<(error?: string) => void> = [];
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    await d.workbench.refresh();
    const historyCount = historyRequests(f).filter(command => !command.workerId).length;
    f.onHistory((_command, release) => held.push(release));
    const selecting = d.workbench.call('activate', { workspaceId: d.current().id }).catch(error => error);
    await until(() => held.length === 1);
    const listCount = () => f.requests.filter(request => request.kind === 'workspaces' && (request.command as any).action === 'list').length;
    const before = listCount();
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    f.daemonOnline(); await until(() => listCount() > before);
    held.shift()!('Old connection lost'); await selecting;
    await until(() => held.length === 1);
    held.shift()!(); await d.workbench.refresh();
    assert.equal(d.current().canSend, true);
    assert.equal(d.current().composerNotice, undefined);
    assert.equal(historyRequests(f).filter(command => !command.workerId).length, historyCount + 2);
  } finally { for (const release of held) release(); await f.close(); }
});

test('history preloads skip removed and preparing worktrees before starting the next read', async () => {
  const f = await fixture(true); preloadWorkers(f);
  f.workers[3]!.state = 'creating';
  const held: Array<() => void> = [];
  f.onHistory((command, release) => command.workerId ? held.push(release) : release());
  try {
    const d = f.desktop(); await until(() => held.length === 2);
    f.archiveRemotely(preloadId(2));
    await until(() => !d.workbench.snapshot.workspaces.some(w => w.workerId === preloadId(2)));
    for (const release of held) release();
    await until(() => (d.workbench as any).historyPreloads.size === 0);
    assert.deepEqual(historyRequests(f).filter(c => c.workerId).map(c => c.workerId), [preloadId(0), preloadId(1)]);
  } finally { await f.close(); }
});

test('idle history stays quiet and active recovery never disables a loaded composer', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = await fixture(true);
  try {
    let visible = true;
    const d = f.desktop('owner', undefined, () => visible);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    // Taking control reconnects and refreshes saved history without disabling
    // the loaded composer. Finish that setup before measuring idle polling.
    await until(() => !(d.workbench as any).listing && !(d.workbench as any).entries.get(d.current().id).loading);
    const historyCount = () => f.requests.filter(r => r.kind === 'workspaces' && (r.command as any).action === 'history').length;
    const before = historyCount();
    t.mock.timers.tick(180_000);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(historyCount(), before, 'idle minutes must not fetch history');

    const run = uuidv7();
    f.accept({ id: run, prompt: 'Active work' });
    await until(() => d.current().status === 'running' && historyCount() > before);
    await until(() => !(d.workbench as any).entries.get(d.current().id).loading);
    const activeCount = historyCount();
    visible = false;
    t.mock.timers.tick(60_000);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(historyCount(), activeCount, 'hidden windows do not poll active history');
    visible = true;
    let release: (() => void) | undefined;
    f.holdHistory(value => { release = value; });
    t.mock.timers.tick(60_000);
    await until(() => !!release);
    assert.equal(d.current().canSend, true);
    assert.equal(d.current().historyLoading, false);
    assert.equal(d.current().composerNotice, undefined);
    assert.equal(d.current().writable, true);
    assert.equal(d.current().messages.some(m => m.text === 'Saved answer from mobile'), true);
    t.mock.timers.tick(60_000);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(historyCount(), activeCount + 1, 'slow recovery requests are coalesced');
    release!();
    await until(() => !(d.workbench as any).entries.get(d.current().id).loading);
    f.append(run, { type: 'done', text: 'Finished' });
    await until(() => d.current().status === 'idle' && historyCount() > activeCount + 1);
    await until(() => !(d.workbench as any).entries.get(d.current().id).loading);
    const doneCount = historyCount();
    t.mock.timers.tick(180_000);
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(historyCount(), doneCount, 'finished work returns to idle without polling');
    assert.equal(d.current().canSend, true);
  } finally { await f.close(); }
});

test('composer notices distinguish a lost connection from another device owning control', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop();
    await until(() => !!d.current() && !d.current().historyLoading);
    assert.equal(d.current().composerNotice, 'Waiting for the computer connection…');
    d.client.takeControl(); await until(() => !!d.current().canSend);
    assert.equal(d.current().composerNotice, undefined);
    assert.equal(d.workbench.snapshot.workReady, true);
    d.setWorkReady(false);
    assert.equal(d.workbench.snapshot.workReady, false);
    assert.equal(d.current().canSend, false);
    assert.equal(d.current().composerNotice, 'Checking computer compatibility…');
    d.setWorkReady(true);
    assert.equal(d.current().canSend, true, 'loaded conversations can send while saved history refreshes');
    await until(() => !!d.current().canSend);
    f.daemonOffline();
    await until(() => !d.current().canSend);
    assert.equal(d.workbench.snapshot.workReady, false);
    assert.equal(d.current().composerNotice, 'Your computer is offline.');
    await assert.rejects(d.workbench.call('push', { workspaceId: d.current().id }), /computer is unavailable.*not been sent/);
    d.client.close();
    assert.equal(d.current().canSend, false);
    assert.equal(d.current().composerNotice, 'Reconnecting to your computer…');
    assert.equal(d.current().historyLoading, false);
    assert.equal(d.current().messages.at(-1)?.text, 'Saved answer from mobile');
    d.client.start();
    await until(() => d.current().composerNotice === 'Waiting for the computer connection…');
    assert.equal(d.current().canSend, false);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    assert.equal(d.current().composerNotice, undefined);
  } finally { await f.close(); }
});

test('navigation separates saved work from the repository catalog, including older hosts', async () => {
  for (const navigation of [false, true]) {
    const f = await fixture(navigation);
    try {
      const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
      const entries = d.workbench.snapshot.workspaces;
      assert.equal(entries.find(w => w.repoId === 'repo')?.opened, true);
      const unused = entries.find(w => w.repoId === 'unused')!;
      assert.equal(unused.opened, false);
      assert.equal(unused.name, 'Main');
      assert.equal(f.requests.some(r => r.kind === 'code'), false);
      await d.workbench.call('activate', { workspaceId: unused.id });
      assert.equal(d.workbench.snapshot.workspaces.find(w => w.id === unused.id)?.opened, true);
      assert.ok(f.requests.some(r => r.kind === 'workspaces' && (r.command as any).repoId === 'unused' && (r.command as any).open));
      if (navigation) {
        const second = f.desktop(); await until(() => !!second.current() && !second.current().historyLoading);
        assert.equal(second.workbench.snapshot.workspaces.find(w => w.repoId === 'unused')?.opened, true);
      }
      assert.equal(f.requests.some(r => r.kind === 'code'), false, 'navigation never executes a prompt');
    } finally { await f.close(); }
  }
});

test('sidebar publishing is passive and rejects snapshots from a former connection or account', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop();
    await until(() => !!d.workbench.snapshot.desktopNavigation && !d.current().historyLoading);
    f.yieldControl();
    await until(() => d.client.presence?.readOnly === true);
    const scope = d.workbench.snapshot.desktopNavigation!;
    const publishes = () => f.requests.filter(request => request.kind === 'workspaces' && (request.command as any)?.desktopNavigation);
    await d.workbench.call('publishDesktopNavigation', { ...scope, openRepos: ['repo'] });
    assert.deepEqual(publishes().map(req => req.command), [{ action: 'list', desktopNavigation: { computerId: scope.computerId, openRepos: ['repo'] } }]);
    d.setWorkReady(false);
    await d.workbench.call('publishDesktopNavigation', { ...scope, openRepos: [] });
    d.setWorkReady(true);
    await until(() => !!d.workbench.snapshot.desktopNavigation);
    await d.workbench.call('publishDesktopNavigation', { ...scope, openRepos: [] });
    assert.equal(publishes().length, 1);
    await d.workbench.call('publishDesktopNavigation', { ...d.workbench.snapshot.desktopNavigation, openRepos: [] });
    assert.equal(publishes().length, 2);
    d.setAccount('another');
    await d.workbench.call('publishDesktopNavigation', { ...scope, openRepos: [] });
    assert.equal(publishes().length, 2);
    assert.equal(f.requests.some(req => req.kind === 'code' || req.type === 'client_command'), false);
  } finally { await f.close(); }
});

test('an automatic desktop creates on the first click while another device has attention', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    f.automaticControl(); await until(() => d.client.presence?.automaticControl === 1);
    assert.equal(d.current().canSend, true);
    assert.equal(d.current().composerNotice, undefined);
    await d.workbench.call('newTask', { workspaceId: d.current().id });
    assert.equal(f.requests.filter(r => r.kind === 'workspaces' && (r.command as any).action === 'create').length, 1);
    assert.equal(d.client.connected, true);
    assert.equal(f.requests.some(r => r.kind === 'code'), false);
  } finally { await f.close(); }
});

test('verified workbench delivery reloads the frozen receipt after a lost acknowledgement', async () => {
  const f = await fixture(true, false, undefined, false, true);
  const directory = await mkdtemp(join(tmpdir(), 'verified-desktop-outbox-'));
  try {
    const scope = { accountId: 'owner', computerId: 'host-one', protocol: 1, deviceId: 'desktop-pair' };
    const identity = JSON.stringify([scope.accountId, scope.computerId]);
    const disk = () => new FileDeliveryStore(directory, {
      available: async () => true, encrypt: async value => Buffer.from(value), decrypt: async value => value.toString(),
    });
    let committed: FrozenCodeSend | undefined;
    let sends = 0, receipts = 0, restarted = false;
    let lostAck!: () => void;
    const hold = new Promise<void>(resolve => { lostAck = resolve; });
    const provider: WorkbenchConnection['verifiedCodeWrites'] = {
      scope: () => scope,
      grant(kind) {
        if (kind !== (restarted ? 'lan' : 'same-host')) return { state: 'unavailable' };
        return { state: 'ready', scope, generation: kind, expiresAt: Date.now() + 30_000, route: {
          kind,
          async send(input) {
            sends++;
            const [saved] = await disk().list(identity);
            assert.ok(saved && !isShellDelivery(saved));
            assert.deepEqual(saved.frozen, input);
            assert.equal(JSON.stringify(saved.request), input.body);
            committed = input;
            await hold;
            return { state: 'unavailable' };
          },
          async receipt(input) {
            receipts++;
            assert.deepEqual(input, committed);
            return { state: 'receipt', value: { state: 'accepted', requestId: input.id, revision: input.revision,
              requestDigest: input.digest } };
          },
        } };
      },
    };
    const first = f.desktop('owner', undefined, undefined, disk(), undefined, provider);
    await until(() => !!first.current() && !first.current().historyLoading);
    first.client.takeControl();
    await until(() => first.current().canSend === true);
    const created = await first.workbench.call('newTask', { workspaceId: first.current().id }) as Snapshot;
    await first.workbench.call('send', { workspaceId: created.activeId, text: 'A durable message' });
    await until(() => committed !== undefined);
    const id = committed!.id;
    assert.equal(f.requests.some(r => r.kind === 'code' && r.id === id), false);
    first.workbench.close();
    first.client.close();
    restarted = true;
    lostAck();
    const reopened = disk();
    const second = f.desktop('owner', undefined, undefined, reopened, undefined, provider);
    await until(() => !!second.current() && !second.current().historyLoading);
    second.client.takeControl();
    await until(() => f.requests.some(r => r.kind === 'pull' && r.targetId === id));
    assert.deepEqual(await reopened.list(identity), [], 'the exact verified receipt settles the outbox');
    assert.equal(receipts, 1);
    assert.equal(sends, 1);
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 0);
  } finally { await f.close(); await rm(directory, { recursive: true, force: true }); }
});

test('new worktrees use the paired computer sequence and preserve Main without running a prompt', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const main = d.current();
    await assert.rejects(d.workbench.call('newTask', { workspaceId: main.id }), /action was not sent/);
    assert.equal(f.requests.some(r => r.kind === 'workspaces' && (r.command as any).action === 'create'), false);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    for (const name of ['Worktree 7', 'Worktree 8']) {
      const next = await d.workbench.call('newTask', { workspaceId: main.id }) as Snapshot;
      const active = next.workspaces.find(w => w.id === next.activeId)!;
      assert.equal(active.name, name);
      assert.equal(active.repoId, main.repoId);
      assert.equal(active.isolated, true);
      assert.equal(active.messages.length, 0);
      assert.equal(active.canSend, true);
      assert.equal(next.workspaces.find(w => w.id === main.id)?.name, 'Main');
    }
    const creates = f.requests.filter(r => r.kind === 'workspaces' && (r.command as any).action === 'create');
    assert.equal(creates.length, 2);
    assert.ok(creates.every(r => !Object.hasOwn(r.command as object, 'title')), 'the host chooses the sequence');
    assert.notEqual((creates[0].command as any).workerId, (creates[1].command as any).workerId);
    assert.equal(f.requests.some(r => r.kind === 'code'), false);
    await d.workbench.call('chooseRepository');
    assert.deepEqual(d.workbench.snapshot.workspaces.filter(w => w.isolated).map(w => w.name), ['Worktree 7', 'Worktree 8']);
    await d.workbench.call('activate', { workspaceId: main.id });
    assert.equal(d.workbench.snapshot.activeId, main.id);
    assert.equal(d.current().messages.at(-1)?.text, 'Saved answer from mobile');
  } finally { await f.close(); }
});

test('a list captured before creation cannot remove the newly selected worktree', async () => {
  const f = await fixture(true);
  let release: (() => void) | undefined;
  try {
    const d = f.desktop();
    await until(() => !!d.current()?.messages.length);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.refresh();
    const request = d.client.request.bind(d.client);
    d.client.request = async input => {
      const saved = await request(input);
      if (input.kind === 'workspaces' && input.command.action === 'list')
        await new Promise<void>(resolve => { release = resolve; });
      return saved;
    };
    const refreshing = d.workbench.refresh();
    await until(() => !!release);
    const created = await d.workbench.call('newTask', { workspaceId: d.current().id }) as Snapshot;
    const worker = created.workspaces.find(item => item.id === created.activeId)!;
    assert.equal(worker.isolated, true);
    release!(); await refreshing;
    assert.equal(d.workbench.snapshot.activeId, worker.id);
    assert.ok(d.workbench.snapshot.workspaces.some(item => item.id === worker.id));
  } finally { release?.(); await f.close(); }
});

test('repository-scoped snapshots retain other repositories and their selected worktrees', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const main = d.current();
    const other = d.workbench.snapshot.workspaces.find(w => w.repoId === 'unused')!;
    await d.workbench.call('newTask', { workspaceId: main.id });
    const retained = d.workbench.snapshot.activeId!;
    await d.workbench.call('newTask', { workspaceId: other.id });
    await d.workbench.call('activate', { workspaceId: retained });
    const otherWorkers = f.workers.filter(w => w.repoId === 'unused');
    f.workspaceUpdate({ workers: otherWorkers.map(w => ({ ...w, title: 'Renamed elsewhere' })),
      scope: { repoIds: ['unused'], revision: 3 } });
    await until(() => d.workbench.snapshot.workspaces.some(w => w.name === 'Renamed elsewhere'));
    assert.equal(d.workbench.snapshot.activeId, retained);
    assert.ok(d.workbench.snapshot.workspaces.some(w => w.id === retained));
    // An authoritative empty list removes only worktrees in its own repository.
    f.workspaceUpdate({ workers: [], scope: { repoIds: ['unused'], revision: 4 } });
    await until(() => !d.workbench.snapshot.workspaces.some(w => w.repoId === 'unused' && w.isolated));
    assert.ok(d.workbench.snapshot.workspaces.some(w => w.id === retained));
    assert.equal(d.workbench.snapshot.activeId, retained);
    f.workspaceUpdate({ workers: [], scope: { repoIds: ['repo', 'unused'], revision: 5 } });
    await until(() => !d.workbench.snapshot.workspaces.some(w => w.isolated));
    assert.equal(d.workbench.snapshot.activeId, main.id);
  } finally { await f.close(); }
});

test('worktree preparation and archive updates drive only the affected conversation aurora', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const main = d.current();
    let release!: () => void;
    f.holdCreate(done => { release = done; });
    const creating = d.workbench.call('newTask', { workspaceId: main.id });
    const selected = () => d.workbench.snapshot.workspaces.find(w => w.id === d.workbench.snapshot.activeId)!;
    await until(() => !!selected()?.preparing);
    const worker = f.workers[0];
    assert.equal(selected().workerId, worker.workerId, 'creation opens before the slow create request finishes');
    assert.equal(workspaceAurora(selected()), 'create');
    assert.equal(selected().canSend, false);
    assert.equal(selected().toolsAvailable, false);
    worker.state = 'ready'; worker.setup = 'running'; release(); await creating;
    assert.equal(workspaceAurora(selected()), 'create', 'setup retains the gold aurora');
    assert.equal(selected().path, '', 'setup does not read a checkout that is still being prepared');
    worker.setup = undefined; f.workspaceUpdate({ workers: f.workers });
    await until(() => selected().path === '/fixture/repo');
    assert.equal(workspaceAurora(selected()), null);
    assert.equal(selected().canSend, true);
    worker.setup = 'failed'; worker.error = 'Setup command failed';
    f.workspaceUpdate({ workers: f.workers });
    await until(() => !!selected().preparationError);
    assert.equal(workspaceAurora(selected()), null);
    worker.setup = undefined; worker.error = undefined;
    const operation: WorktreeOperation = { id: uuidv7(), repoId: worker.repoId, workerId: worker.workerId,
      title: worker.title, action: 'archive', state: 'waiting', message: 'Waiting for work to finish', updatedAt: new Date().toISOString() };
    f.workspaceUpdate({ workers: f.workers, operations: [operation] });
    await until(() => selected().lifecycle?.state === 'waiting');
    assert.equal(workspaceAurora(selected()), null, 'a waiting receipt is not archiving');
    operation.state = 'running'; operation.message = 'Archiving worktree…';
    f.workspaceUpdate({ workers: f.workers, operations: [operation] });
    await until(() => workspaceAurora(selected()) === 'archive');
    assert.equal(selected().canSend, false, 'archive in progress cannot accept another coding turn');
    f.workspaceUpdate({ workers: f.workers });
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(workspaceAurora(selected()), 'archive', 'partial updates retain lifecycle state');
    await d.workbench.call('activate', { workspaceId: main.id });
    assert.equal(workspaceAurora(selected()), null, 'another conversation does not inherit the glow');
    await d.workbench.call('activate', { workspaceId: d.workbench.snapshot.workspaces.find(w => w.workerId === worker.workerId)!.id });
    operation.state = 'blocked'; f.workspaceUpdate({ workers: f.workers, operations: [operation] });
    await until(() => workspaceAurora(selected()) === null);
    operation.state = 'running'; f.workspaceUpdate({ workers: f.workers, operations: [operation] });
    await until(() => workspaceAurora(selected()) === 'archive');
    worker.state = 'archived'; operation.state = 'done';
    f.workspaceUpdate({ workers: f.workers, operations: [operation], scope: { repoIds: ['repo', 'unused'], revision: 1 } });
    await until(() => selected().id === main.id);
    assert.equal(workspaceAurora(selected()), null);
  } finally { await f.close(); }
});

test('slow creation does not take selection back after the user navigates away', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const main = d.current(); let release!: () => void;
    f.holdCreate(done => { release = done; });
    const creating = d.workbench.call('newTask', { workspaceId: main.id });
    await until(() => d.workbench.snapshot.activeId !== main.id);
    await d.workbench.call('activate', { workspaceId: main.id });
    f.workers[0].state = 'ready'; release(); await creating;
    assert.equal(d.workbench.snapshot.activeId, main.id);
  } finally { await f.close(); }
});

test('working aurora requires an executing turn and yields to lifecycle progress', () => {
  assert.equal(workspaceAurora({ status: 'running', hasActiveTurn: false }), null);
  assert.equal(workspaceAurora({ status: 'running', hasActiveTurn: true }), 'work');
  assert.equal(workspaceAurora({ status: 'needs-approval', hasActiveTurn: true }), null);
  assert.equal(workspaceAurora({ status: 'failed', hasActiveTurn: false }), null);
  assert.equal(workspaceAurora({ status: 'running', hasActiveTurn: true, preparing: true }), 'create');
});

test('one unreadable legacy conversation cannot hide the rest of the computer', async () => {
  const f = await fixture();
  try {
    f.failUnusedHistory();
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    assert.match(d.current().messages.map(m => m.text).join('\n'), /Saved answer from mobile/);
    assert.equal(d.workbench.snapshot.workspaces.find(w => w.repoId === 'unused')?.opened, true);
    assert.ok(d.events.some(event => event.type === 'hostError' && event.message.includes('could not be checked')));
    assert.equal(f.requests.some(r => r.kind === 'code'), false);
  } finally { await f.close(); }
});

test('desktop delivers image bytes with text and image-only turns and rejects invalid attachments before sending', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    const images = [{ mediaType: 'image/png', dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=' }];
    for (const text of ['Explain this screenshot', '']) {
      await d.workbench.call('send', { workspaceId, text, images });
      const sent = f.requests.filter(request => request.kind === 'code').at(-1)!;
      assert.deepEqual(sent.images, images);
      assert.equal(sent.prompt, text || 'Please look at the attached images.');
      assert.equal(sent.imageOnly, !text);
      assert.equal(sent.queue, true);
    }
    const before = f.requests.filter(request => request.kind === 'code').length;
    for (const invalid of [Array(7).fill(images[0]), [{ mediaType: 'text/plain', dataBase64: 'abc' }],
      [{ mediaType: 'image/png', dataBase64: 'A'.repeat(5_000_001) }], [{ mediaType: 'image/png', dataBase64: '' }]]) {
      await assert.rejects(d.workbench.call('send', { workspaceId, text: 'Invalid', images: invalid }), /Attach up to 6/);
    }
    await assert.rejects(d.workbench.call('send', { workspaceId, text: '', images: [] }), /Write a message/);
    assert.equal(f.requests.filter(request => request.kind === 'code').length, before);
  } finally { await f.close(); }
});

test('Send refreshes stale sign-in once and sends the same draft without pinning a session', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.refresh();
    await d.workbench.call('settings', { workspaceId: d.current().id, provider: 'codex', model: 'gpt-fixture', permissionMode: 'auto', runCommand: '', effort: 'high' });
    f.setProviderHealth('codex', { auth: 'login_required', allowance: 'unknown', problem: 'login' });
    await until(() => d.client.presence?.runtime?.providers.codex.auth === 'login_required');
    const before = f.requests.length;
    const images = [{ mediaType: 'image/png', dataBase64: 'aW1hZ2U=' }];
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Continue after sign-in', images });
    const requests = f.requests.slice(before);
    assert.deepEqual(requests.filter(r => r.kind === 'models').map(r => r.provider), ['codex']);
    const sent = requests.filter(r => r.kind === 'code');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].prompt, 'Continue after sign-in');
    assert.deepEqual(sent[0].images, images);
    assert.equal(sent[0].provider, 'codex');
    assert.equal(sent[0].resume, undefined);
    assert.ok(requests.findIndex(r => r.kind === 'models') < requests.findIndex(r => r.kind === 'code'));
  } finally { await f.close(); }
});

test('a failed sign-in check keeps the draft out of chat until a later explicit Send succeeds', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.refresh();
    f.setProviderHealth('claude', { auth: 'login_required', allowance: 'unknown' });
    await until(() => d.client.presence?.runtime?.providers.claude.auth === 'login_required');
    f.onModelCheck((_, finish) => finish('Sign in again. Your draft is kept.'));
    const input = { workspaceId: d.current().id, text: 'My saved draft' };
    await assert.rejects(d.workbench.call('send', input), /Sign in again/);
    assert.equal(f.requests.filter(r => r.kind === 'models').length, 1);
    assert.equal(f.requests.some(r => r.kind === 'code'), false);
    assert.equal(d.current().queue.length, 0);
    assert.equal(d.current().messages.some(m => m.text === input.text), false);
    f.onModelCheck(undefined);
    await d.workbench.call('send', input);
    assert.equal(f.requests.filter(r => r.kind === 'models').length, 2);
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 1);
    assert.equal(d.current().messages.filter(m => m.text === input.text).length, 1);
  } finally { await f.close(); }
});

for (const provider of ['claude', 'codex'] as const) test(`composer restores retained ${provider} settings after a global provider switch`, async () => {
  const resume = `lucidity-session:${Buffer.from(JSON.stringify({ provider, id: 'retained', model: `${provider}-saved-model`, effort: 'low' })).toString('base64url')}`;
  const f = await fixture(true, false, resume, false, false, { ...config, codeProvider: provider === 'claude' ? 'codex' : 'claude' });
  try {
    const d = f.desktop();
    await until(() => !!d.current() && !d.current().historyLoading);
    await d.workbench.refresh();
    assert.equal(d.current().provider, provider);
    assert.equal(d.current().model, `${provider}-saved-model`);
    assert.equal(d.current().effort, 'low', 'another provider’s global effort cannot replace the saved effort');
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('settings', { workspaceId: d.current().id, provider, model: 'explicit-choice', effort: 'max', permissionMode: 'auto', runCommand: '' });
    await d.workbench.refresh();
    assert.equal(d.current().model, 'explicit-choice');
    assert.equal(d.current().effort, 'max', 'conversation overrides take precedence over retained settings');
    assert.equal(f.requests.some(request => request.kind === 'code'), false);
  } finally { await f.close(); }
});

test('continuing a saved Codex conversation checks stale session and admission providers without switching', async () => {
  const resume = `lucidity-session:${Buffer.from(JSON.stringify({ provider: 'codex', id: 'saved-codex' })).toString('base64url')}`;
  const f = await fixture(true, false, resume);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.refresh();
    assert.equal(d.current().provider, 'codex');
    for (const provider of ['claude', 'codex'] as const) f.setProviderHealth(provider, { auth: 'login_required', allowance: 'unknown' });
    await until(() => Object.values(d.client.presence!.runtime!.providers).every(health => health.auth === 'login_required'));
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Continue the saved conversation' });
    assert.deepEqual(f.requests.filter(r => r.kind === 'models').map(r => r.provider), ['codex', 'claude']);
    const sent = f.requests.filter(r => r.kind === 'code');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].provider, undefined);
    assert.equal(sent[0].resume, undefined);
    assert.equal(d.current().provider, 'codex');
  } finally { await f.close(); }
});

test('a successful sign-in check can send before the relay publishes refreshed health', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.refresh();
    f.setProviderHealth('claude', { auth: 'login_required', allowance: 'unknown' });
    await until(() => d.client.presence?.runtime?.providers.claude.auth === 'login_required');
    f.onModelCheck((_, finish) => finish(undefined, false));
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Send after checking sign-in' });
    assert.equal(d.client.presence?.runtime?.providers.claude.auth, 'login_required', 'the client still has the old status');
    assert.equal(f.requests.filter(r => r.kind === 'models').length, 1);
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 1);
  } finally { await f.close(); }
});

test('provider recovery never sends after control, computer or compatibility changes', async () => {
  for (const change of ['control', 'computer', 'compatibility'] as const) {
    const f = await fixture(true);
    let finish: ((error?: string, publish?: boolean) => void) | undefined;
    try {
      const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
      d.client.takeControl(); await until(() => !!d.current().canSend);
      await d.workbench.refresh();
      f.setProviderHealth('claude', { auth: 'login_required', allowance: 'unknown' });
      await until(() => d.client.presence?.runtime?.providers.claude.auth === 'login_required');
      f.onModelCheck((_, done) => { finish = done; });
      const pending = d.workbench.call('send', { workspaceId: d.current().id, text: 'Do not send elsewhere' });
      const rejected = assert.rejects(pending, /control|device|changed|reconnect|conversation/i);
      await until(() => !!finish);
      if (change === 'control') {
        f.yieldControl(); await until(() => !!d.client.presence?.readOnly);
      } else if (change === 'computer') {
        f.switchComputer(); await until(() => d.client.presence?.computer?.id === 'host-two');
      } else d.setWorkReady(false);
      // Successful model discovery must not override a later presence change.
      finish!(undefined, false);
      await rejected;
      assert.equal(f.requests.some(r => r.kind === 'code'), false);
    } finally { finish?.('Check ended.'); await f.close(); }
  }
});

test('idle send publishes directly in chat before acceptance and stays there through queued receipts', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.refresh();
    f.holdAcceptance();
    const before = f.requests.length;
    let confirmed = false;
    const sending = d.workbench.call('send', { workspaceId: d.current().id, text: 'Show this immediately' }).then(() => { confirmed = true; });
    void sending.catch(() => {});
    await until(() => f.requests.some(r => r.kind === 'code'));
    assert.equal(f.requests.slice(before).some(r => r.kind === 'workspaces' || r.kind === 'workspace-io'), false);
    assert.equal(f.requests.slice(before).some(r => r.kind === 'models'), false, 'healthy providers need no extra check');
    await until(() => d.events.some(e => e.type === 'snapshot' && e.snapshot.workspaces.some(w => w.messages.some(m => m.text === 'Show this immediately'))));
    assert.equal(confirmed, false, 'a pending message is not a delivery confirmation');
    assert.equal(d.current().hasActiveTurn, false, 'sending is not execution');
    assert.equal(d.current().queue.length, 0);
    const request = f.requests.find(r => r.kind === 'code')!;
    f.accept(request, 'queued'); await sending;
    await d.workbench.refresh();
    assert.equal(d.current().queue.length, 0);
    assert.equal(d.current().messages.filter(m => m.text === 'Show this immediately').length, 1);
    assert.equal(d.current().hasActiveTurn, false);
    f.append(String(request.id), { type: 'queue_state', state: 'running' });
    await until(() => !!d.current().hasActiveTurn);
    assert.equal(d.current().messages.filter(m => m.text === 'Show this immediately').length, 1);
    assert.equal(d.events.some(e => e.type === 'snapshot' && e.snapshot.workspaces.some(w => w.queue.some(q => q.id === request.id))), false, 'no intermediate snapshot flashes the queue');
  } finally { await f.close(); }
});

test('follow-ups still enter the queue immediately and cannot be removed before acceptance', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'First turn' });
    f.holdAcceptance();
    const sending = d.workbench.call('send', { workspaceId: d.current().id, text: 'Follow up' });
    void sending.catch(() => {});
    await until(() => d.current().queue.length === 1);
    const queued = d.current().queue[0];
    assert.equal(queued.text, 'Follow up');
    assert.equal(queued.pending, true);
    assert.equal(d.current().messages.some(message => message.text === 'Follow up'), false);
    await assert.rejects(d.workbench.call('dropQueued', { workspaceId: d.current().id, promptId: queued.id }), /Waiting for the computer/);
    await until(() => f.requests.some(request => request.id === queued.id));
    f.accept(f.requests.find(request => request.id === queued.id)!); await sending;
    assert.equal(d.current().queue[0].pending, false);
  } finally { await f.close(); }
});

test('sending during a slow background refresh preserves the pending message', async () => {
  const f = await fixture(true);
  let release: (() => void) | undefined;
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    // Finish the reconnect refresh before installing the delayed read.
    await d.workbench.refresh();
    f.holdHistory(value => { release = value; });
    const refresh = d.workbench.refresh();
    void refresh.catch(() => {});
    await until(() => !!release);
    f.holdAcceptance();
    const sending = d.workbench.call('send', { workspaceId: d.current().id, text: 'Do not wait for refresh' });
    void sending.catch(() => {});
    await until(() => f.requests.some(r => r.kind === 'code'));
    const request = f.requests.find(r => r.kind === 'code')!;
    release!(); await refresh;
    assert.equal(d.current().queue.length, 0);
    assert.equal(d.current().messages.filter(message => message.id === `${request.id}:user`).length, 1);
    assert.equal(d.current().hasActiveTurn, false);
    f.accept(request); await sending;
    await until(() => d.current().messages.some(m => m.text === 'Do not wait for refresh'));
    assert.equal(d.current().messages.filter(m => m.text === 'Do not wait for refresh').length, 1);
  } finally { release?.(); await f.close(); }
});

test('desktop restores mobile history, waits for durable acceptance, and never supplies a stale session', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    assert.equal(d.current().messages.at(-1)?.text, 'Saved answer from mobile');
    assert.equal(d.current().writable, false);
    await assert.rejects(d.workbench.call('send', { workspaceId: d.current().id, text: 'Continue' }), /action was not sent/);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance(); let resolved = false;
    const sending = d.workbench.call('send', { workspaceId: d.current().id, text: 'Continue on desktop' }).then(() => { resolved = true; });
    await until(() => f.requests.some((r) => r.kind === 'code'));
    const request = f.requests.find((r) => r.kind === 'code')!;
    assert.equal(resolved, false); assert.equal(request.resume, undefined); assert.equal(request.provider, undefined);
    assert.equal(request.mode, 'in-place'); assert.equal(request.queue, true); assert.equal(request.expectedBranch, 'main');
    assert.equal(f.requests.some((r) => r.kind === 'pull' && r.targetId === request.id), false);
    f.accept(request); await sending;
    f.append(String(request.id), { type: 'delta', text: 'Still working' });
    await until(() => d.current().messages.at(-1)?.text === 'Still working');
    f.disconnect(); f.append(String(request.id), { type: 'done', text: 'Finished while disconnected', sessionId: 'new-canonical-session' });
    await until(() => d.current().messages.at(-1)?.text === 'Finished while disconnected');
    assert.equal(d.current().writable, false);
    assert.equal(f.requests.filter((r) => r.kind === 'code').length, 1);
    const originalId = d.current().id;
    d.workbench.close(); d.client.close();
    const reopened = f.desktop(); await until(() => reopened.current()?.messages.at(-1)?.text === 'Finished while disconnected');
    assert.equal(reopened.current().id, originalId);
    assert.equal(f.requests.some((r) => r.kind === 'cancel'), false);
    f.switchComputer(); await until(() => !!reopened.current() && !reopened.current().historyLoading && reopened.current().id !== originalId);
    assert.equal(reopened.current().messages.length, 0);
  } finally { await f.close(); }
});

test('sends wait for reconnect, then automatically inspect an interrupted run', async () => {
  const f = await fixture(true);
  let release: (() => void) | undefined;
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const input = { workspaceId: d.current().id, text: 'Keep the safety checks' };
    d.setWorkReady(false);
    await assert.rejects(d.workbench.call('send', input), /reconnect/);
    f.holdHistory(value => { release = value; });
    d.setWorkReady(true);
    await until(() => !!release);
    assert.equal(d.current().canSend, true, 'the reconnected chat stays usable during catch-up');
    release!(); await until(() => !!d.current().canSend);
    const interrupted = uuidv7();
    f.accept({ id: interrupted, prompt: 'Interrupted elsewhere' });
    f.append(interrupted, { type: 'error', code: 'interrupted_unknown', message: 'Review this turn.' });
    await until(() => !!d.current().reviewRequestId);
    assert.equal(d.current().canSend, true);
    assert.equal(f.requests.some(request => request.kind === 'code'), false, 'loading an interruption never starts execution');
    const held = uuidv7(); f.accept({ id: held, prompt: 'Old queued follow-up' });
    f.append(held, { type: 'queue_state', state: 'queued', blockedBy: interrupted });
    await until(() => d.current().queue.some(prompt => prompt.id === held));
    const image = { dataBase64: 'aGVsbG8=', mediaType: 'image/png' };
    await d.workbench.call('send', { ...input, images: [image] });
    const sent = f.requests.find(request => request.kind === 'code')!;
    assert.equal(sent.prompt, input.text);
    assert.deepEqual(sent.images, [image]);
    assert.equal(sent.recoveryOf, interrupted);
    assert.ok(sent.recoveryReviewId);
    assert.notEqual(sent.id, interrupted);
    assert.equal(sent.afterRequestId, undefined);
    assert.equal(d.current().reviewRequestId, undefined);
    f.append(String(sent.id), { type: 'done', text: 'Verified', sessionId: 'canonical-phone-session' });
    await until(() => d.current().messages.some(m => m.text === 'Verified'));
    await d.workbench.call('send', { ...input, text: 'A separate next message' });
    assert.equal(f.requests.filter(request => request.kind === 'code').at(-1)?.afterRequestId, undefined);
    assert.ok(d.current().queue.some(prompt => prompt.id === held), 'held follow-ups are not silently released');
  } finally { release?.(); await f.close(); }
});

test('late history cannot rewind live output; approvals and queued cancellation target the original run', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Do the work' });
    const active = String(f.requests.find((r) => r.kind === 'code')!.id);
    f.append(active, { type: 'delta', text: 'First' });
    let release: (() => void) | undefined;
    f.holdHistory((value) => { release = value; });
    const loading = d.workbench.call('activate', { workspaceId: d.current().id });
    await until(() => !!release);
    f.append(active, { type: 'delta', text: ' and second' });
    await until(() => d.current().messages.at(-1)?.text === 'First and second');
    release!(); await loading;
    assert.equal(d.current().messages.at(-1)?.text, 'First and second');
    const approvalId = uuidv7();
    f.append(active, { type: 'approval_request', id: approvalId, toolName: 'Bash', toolInput: { command: 'build' } });
    await until(() => d.current().status === 'needs-approval');
    await d.workbench.call('approve', { workspaceId: d.current().id, approvalId, allow: true });
    assert.equal(f.requests.find((r) => r.kind === 'permission')?.targetId, active);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Then test' });
    const queued = f.requests.filter((r) => r.kind === 'code').at(-1)!;
    assert.equal(queued.afterRequestId, active);
    await until(() => d.current().queue.length === 1);
    await d.workbench.call('dropQueued', { workspaceId: d.current().id, promptId: queued.id });
    assert.equal(d.current().queue.length, 0);
    await d.workbench.call('stop', { workspaceId: d.current().id });
    await until(() => d.current().status === 'interrupted');
    assert.equal(f.requests.find((r) => r.kind === 'cancel')?.targetId, active);
  } finally { await f.close(); }
});

test('a lost acceptance never replays a prompt or clears it as successful', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance();
    const sending = assert.rejects(d.workbench.call('send', { workspaceId: d.current().id, text: 'Uncertain request' }), /before confirmation/);
    await until(() => f.requests.some((r) => r.kind === 'code')); f.disconnect(); await sending;
    await until(() => d.client.presence?.readOnly === true && !d.current().historyLoading);
    assert.equal(f.requests.filter((r) => r.kind === 'code').length, 1);
    assert.equal(d.current().queue.length, 0);
  } finally { await f.close(); }
});

test('model discovery rejects catalogs from a different provider', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const input = { workspaceId: d.current().id, provider: 'codex' };
    f.onModelCheck((_provider, finish) => finish(undefined, false, 'claude'));
    await assert.rejects(d.workbench.call('providerModels', input), /different agent/);
    f.onModelCheck(undefined);
    const models = await d.workbench.call('providerModels', input) as { id: string }[];
    assert.deepEqual(models.map(model => model.id), ['gpt-fixture']);
  } finally { await f.close(); }
});

for (const durable of [false, true]) test(`Fast mode checks the catalog and binds only the selected turn (durable=${durable})`, async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, durable);
  const store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, undefined, store);
    await until(() => !!d.current() && d.current().model === 'opus');
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    const discover = () => d.workbench.call('providerModels', { workspaceId, provider: 'claude', refresh: true });
    const send = (fastMode?: unknown) => d.workbench.call('send', { workspaceId, text: 'Follow up', fastMode });
    const sends = () => f.requests.filter(r => r.kind === 'code');
    await discover();
    assert.equal(d.current().fastOption, undefined);
    f.supportFast(false);
    await discover();
    assert.equal(d.current().fastOption, undefined);
    f.supportFast(true);
    await discover();
    const exact = { provider: 'claude', model: 'opus-concrete' };
    await assert.rejects(send({ ...exact, scope: 'stale' }), /Fast mode changed/);
    await send();
    await until(() => !!d.current().hasActiveTurn && !!d.current().canSend);
    assert.equal('fastMode' in sends()[0]!, false);
    if (!('fastMode' in CodeRequestSchema.shape)) {
      assert.equal(d.current().fastOption, undefined, 'older desktop protocol must not offer Fast');
      return;
    }
    const first = d.current().fastOption;
    assert.ok(first);
    await assert.rejects(send({ ...first, model: 'opus' }), /Fast mode changed/);
    await assert.rejects(send({ ...first, provider: 'codex' }), /Fast mode changed/);
    d.workbench.invalidateModelCatalogs();
    await discover();
    await assert.rejects(send(first), /Fast mode changed/);
    if (durable) f.holdAcceptance();
    await send(d.current().fastOption);
    await until(() => sends().length >= 2);
    const queued = sends()[1]!;
    assert.deepEqual(queued.fastMode, exact);
    assert.equal(queued.queue, true);
    if (!durable) return;
    const saved = await store.list(JSON.stringify(['owner', 'host-one']));
    const persisted = saved.find(item => item.request.id === queued.id)?.request;
    assert.ok(persisted && 'fastMode' in persisted);
    assert.deepEqual(persisted.fastMode, exact);
    d.workbench.close(); d.client.close();
    f.supportFast(false);
    const reopened = f.desktop('owner', undefined, undefined, store);
    await until(() => !!reopened.current()?.queue.some(q => q.id === queued.id));
    assert.equal(reopened.current().fastOption, undefined);
    f.resumeAcceptance(); reopened.client.takeControl();
    await until(() => f.runs.has(String(queued.id)));
    assert.equal(sends().at(-1)?.id, queued.id);
    assert.deepEqual(sends().at(-1)?.fastMode, exact);
  } finally { await f.close(); }
});

test('Fast mode skips slash commands and keeps filesystem paths as prompts', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop();
    await until(() => d.current()?.model === 'opus');
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    f.supportFast(true);
    await d.workbench.call('providerModels', { workspaceId, provider: 'claude' });
    const fastMode = d.current().fastOption;
    const send = (text: string) => d.workbench.call('send', { workspaceId, text, fastMode });
    await send('/compact keep recent changes');
    await until(() => !!d.current().canSend);
    await send('/tmp/fixture.ts');
    const requests = f.requests.filter(r => r.kind === 'code');
    assert.equal(requests.length, 2);
    assert.equal('fastMode' in requests[0]!, false);
    assert.deepEqual(requests[1]?.fastMode, 'fastMode' in CodeRequestSchema.shape
      ? { provider: 'claude', model: 'opus-concrete' } : undefined);
  } finally { await f.close(); }
});

test('model discovery shares recent worktree reads, reloads on request and expires on disconnect', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const input = { workspaceId: d.current().id, provider: 'codex' };
    const discover = (refresh = false) => d.workbench.call('providerModels', { ...input, refresh });
    const requests = () => f.requests.filter(r => r.kind === 'models');
    const first = await Promise.all([discover(), discover()]);
    assert.deepEqual(first[0], first[1]);
    assert.deepEqual(await discover(), first[0]);
    assert.equal(requests().length, 1);
    await discover(true);
    assert.equal(requests().length, 2, 'explicit reload bypasses a fresh catalog');
    await d.workbench.call('providerModels', { ...input, provider: 'claude' });
    assert.equal(requests().length, 3, 'providers do not share catalogs');
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    f.daemonOnline(); await until(() => !!d.workbench.snapshot.workReady);
    await discover();
    assert.equal(requests().length, 4);
  } finally { await f.close(); }
});

test('provider switching saves conversation settings and sends an explicit transcript handoff', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('settings', { workspaceId: d.current().id, provider: 'codex', model: 'gpt-fixture', effort: 'high', permissionMode: 'auto', runCommand: '' });
    await d.workbench.refresh();
    assert.equal(d.current().model, 'gpt-fixture'); assert.equal(d.current().effort, 'high');
    const result = await d.workbench.call('send', { workspaceId: d.current().id, text: 'Continue with Codex' }) as Snapshot;
    assert.ok(result.workspaces.length);
    const request = f.requests.find((r) => r.kind === 'code')!;
    assert.equal(request.provider, 'codex'); assert.equal(request.resume, undefined);
    const settings = f.requests.find(r => r.kind === 'workspaces' && (r.command as any).action === 'save-model-settings')!;
    assert.deepEqual((settings.command as any).modelPreferences, { provider: 'codex', model: 'gpt-fixture', effort: 'high' });
    assert.equal((request.handoff as { from: string }).from, 'claude');
    assert.match((request.handoff as { transcript: string }).transcript, /Saved answer from mobile/);
    assert.equal(f.requests.filter((r) => r.kind === 'code').length, 1);
  } finally { await f.close(); }
});

test('editor adapter reads as observer, preserves stale saves, and never opens a shell to observe', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const workspaceId = d.current().id;
    const original = await d.workbench.call('read', { workspaceId, path: 'file.txt' }) as { text: string; version: string };
    assert.equal(original.text, 'Shared source');
    await d.workbench.call('terminalOpen', { workspaceId, kind: 'shell', cols: 80, rows: 24 });
    assert.equal(f.requests.some((r) => r.kind === 'workspace-io' && (r.command as any).operation.action === 'terminalOpen'), false);
    await assert.rejects(d.workbench.call('save', { workspaceId, path: 'file.txt', text: 'Denied', version: original.version }), /action was not sent/);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const saved = await d.workbench.call('save', { workspaceId, path: 'file.txt', text: 'Saved on host', version: original.version }) as { ok: boolean };
    assert.equal(saved.ok, true);
    const conflict = await d.workbench.call('save', { workspaceId, path: 'file.txt', text: 'Stale draft', version: original.version }) as { ok: boolean; disk: { text: string } };
    assert.equal(conflict.ok, false); assert.equal(conflict.disk.text, 'Saved on host');
    await d.workbench.call('settings', { workspaceId, provider: 'claude', model: 'opus', effort: 'high', permissionMode: 'auto', runCommand: 'pnpm dev' });
    await d.workbench.call('activate', { workspaceId });
    assert.equal(d.current().runCommand, 'pnpm dev');
    const request = f.requests.find((r) => r.kind === 'workspace-io' && (r.command as any).operation.action === 'save')!;
    assert.equal((request.command as any).repoId, 'repo'); assert.equal((request.command as any).checkout, true);
    assert.equal((request.command as any).operation.workspaceId, undefined);
  } finally { await f.close(); }
});



for (const cold of [false, true]) test(`history timeouts recover quietly with ${cold ? 'no' : 'existing'} content`, async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop();
    if (!cold) await until(() => !!d.current() && !d.current().historyLoading);
    const original = d.client.request.bind(d.client);
    let blocked = true, attempts = 0, opens = 0;
    d.client.request = async input => {
      if (input.kind === 'workspaces' && input.command.action === 'history' && input.command.repoId === 'repo') {
        attempts++; if (input.command.open) opens++;
        if (blocked) throw new RoomRequestTimeoutError(input);
      }
      return original(input);
    };
    if (!cold) await d.workbench.call('activate', { workspaceId: d.current().id });
    await until(() => attempts >= 3 && !!d.current());
    assert.equal(d.current().historyLoading, cold);
    if (!cold) assert.equal(d.current().messages.at(-1)?.text, 'Saved answer from mobile');
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);
    blocked = false;
    await until(() => d.current().messages.at(-1)?.text === 'Saved answer from mobile' && !(d.workbench as any).historyRecovery.size);
    assert.equal(d.current().historyLoading, false);
    assert.equal(opens, cold ? 0 : 1, 'recovery reads do not repeat the open action');
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);
  } finally { await f.close(); }
});

test('history recovery retires on computer change and surfaces explicit read failures', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const original = d.client.request.bind(d.client);
    let mode = 'timeout';
    d.client.request = async input => {
      if (input.kind === 'workspaces' && input.command.action === 'history') {
        if (mode === 'timeout') throw new RoomRequestTimeoutError(input);
        if (mode === 'failure') throw new Error('Saved history needs repair');
      }
      return original(input);
    };
    await d.workbench.call('activate', { workspaceId: d.current().id });
    await until(() => (d.workbench as any).historyRecovery.size === 1);
    mode = 'failure';
    await until(() => d.events.some(event => event.type === 'hostError' && event.message === 'Saved history needs repair'));
    assert.equal((d.workbench as any).historyRecovery.size, 0);
    mode = 'timeout';
    await d.workbench.call('activate', { workspaceId: d.current().id });
    assert.equal((d.workbench as any).historyRecovery.size, 1);
    mode = 'healthy'; const previous = d.current().id;
    f.switchComputer(); await until(() => d.current()?.id !== previous && !d.current()?.historyLoading);
    assert.equal((d.workbench as any).historyRecovery.size, 0);
  } finally { await f.close(); }
});

for (const action of ['cancel', 'steer', 'pause', 'resume', 'edit'] as const) test(`lost ${action} acknowledgement reconciles queue state without replay or warning`, async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    f.automaticControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    await d.workbench.call('send', { workspaceId, text: 'Follow-up draft' });
    const promptId = d.current().queue[0].id;
    if (action === 'resume') await d.workbench.call('setQueuePaused', { workspaceId, paused: true });
    f.muteQueuePush();
    const original = d.client.request.bind(d.client);
    let blocked = true;
    const controls = f.requests.filter(request => request.kind === 'queue-control').length;
    d.client.request = async input => {
      if (input.kind === 'queue-control' && input.action !== 'draft') {
        await original(input); throw new RoomRequestTimeoutError(input);
      }
      if (blocked && input.kind === 'workspaces' && input.command.action === 'history') throw new RoomRequestTimeoutError(input);
      return original(input);
    };
    const change = action === 'pause' || action === 'resume'
      ? d.workbench.call('setQueuePaused', { workspaceId, paused: action === 'pause' })
      : d.workbench.call(action === 'steer' ? 'steerQueued' : action === 'edit' ? 'editQueued' : 'dropQueued', { workspaceId, promptId });
    await until(() => !!d.current().queueChecking);
    assert.equal(d.current().messages.some(message => message.text === 'Current work'), true);
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);
    blocked = false;
    const result = await change;
    assert.equal(d.current().queueChecking, false);
    if (action === 'edit') assert.equal((result as any).text, 'Follow-up draft');
    if (action === 'steer') assert.equal(d.current().messages.filter(message => message.text === 'Follow-up draft').length, 1);
    if (action === 'pause' || action === 'resume') assert.equal(d.current().queueManuallyPaused, action === 'pause');
    const mutations = f.requests.slice().filter(request => request.kind === 'queue-control' && request.action !== 'draft');
    assert.equal(mutations.length, controls + 1, 'the uncertain queue mutation is never sent twice');
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);
  } finally { await f.close(); }
});

test('an unchanged queue stays pending until confirmed and can recover after reconnect', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    f.automaticControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    await d.workbench.call('send', { workspaceId, text: 'Follow-up' });
    const promptId = d.current().queue[0].id;
    let finish!: (accepted: boolean) => void;
    f.holdQueueControl(callback => { finish = callback; });
    const original = d.client.request.bind(d.client);
    d.client.request = async input => {
      if (input.kind === 'queue-control') {
        void original(input).catch(() => {});
        throw new RoomRequestTimeoutError(input);
      }
      return original(input);
    };
    let completed = false;
    const change = d.workbench.call('dropQueued', { workspaceId, promptId }).then(() => { completed = true; });
    await until(() => !!finish && !!d.current().queueChecking);
    await new Promise(resolve => setTimeout(resolve, 90));
    assert.equal(completed, false, 'a readable unchanged queue is not confirmation');
    await assert.rejects(d.workbench.call('dropQueued', { workspaceId, promptId }), /action to finish/);
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    finish(true); f.daemonOnline();
    await change;
    assert.equal(d.current().queueChecking, false);
    assert.equal(f.requests.filter(request => request.kind === 'queue-control').length, 1);
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);
  } finally { await f.close(); }
});

test('queue reconciliation ends on scope change and explicit refusals are not retried', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    f.automaticControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    await d.workbench.call('send', { workspaceId, text: 'Follow-up' });
    const promptId = d.current().queue[0].id;
    f.holdQueueControl(finish => finish(false, 'This queued message cannot be changed.'));
    await assert.rejects(d.workbench.call('dropQueued', { workspaceId, promptId }), /cannot be changed/);
    assert.equal(d.current().queueChecking, false);
    const original = d.client.request.bind(d.client);
    d.client.request = async input => {
      if (input.kind === 'queue-control') throw new RoomRequestTimeoutError(input);
      return original(input);
    };
    const change = assert.rejects(d.workbench.call('dropQueued', { workspaceId, promptId }), /conversation changed/);
    await until(() => !!d.current().queueChecking);
    f.switchComputer(); await change;
    assert.equal((d.workbench as any).queueRecovery.size, 0);
  } finally { await f.close(); }
});


for (const outcome of ['confirmed', 'changed'] as const) test(`queue recovery uses ${outcome} terminal evidence without relying on an optional refresh`, async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    f.automaticControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    await d.workbench.call('send', { workspaceId, text: 'Follow-up' });
    const promptId = d.current().queue[0].id;
    const original = d.client.request.bind(d.client);
    d.client.request = async input => {
      if (input.kind === 'queue-control') {
        if (outcome === 'confirmed') await original(input);
        else {
          f.append(promptId, { type: 'done', text: 'Finished elsewhere' });
          await until(() => !d.current().queue.length);
        }
        throw new RoomRequestTimeoutError(input);
      }
      if (input.kind === 'workspaces' && input.command.action === 'history') throw new RoomRequestTimeoutError(input);
      return original(input);
    };
    const change = d.workbench.call('dropQueued', { workspaceId, promptId });
    if (outcome === 'confirmed') await change;
    else await assert.rejects(change, /queued message changed/);
    assert.equal(d.current().queueChecking, false);
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);
  } finally { await f.close(); }
});

test('queued steering targets the current turn and excludes simultaneous queue actions', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    const activeId = f.requests.find(r => r.kind === 'code')!.id;
    await d.workbench.call('send', { workspaceId, text: 'Use the existing implementation' });
    await d.workbench.call('send', { workspaceId, text: 'Then run checks' });
    await until(() => d.current().queue.length === 2 && !!d.current().canSteerQueued);
    const [queued, later] = d.current().queue;
    let finish: ((accepted: boolean) => void) | undefined;
    f.holdQueueControl(release => { finish = release; });
    const steering = d.workbench.call('steerQueued', { workspaceId, promptId: queued.id });
    await until(() => !!finish);
    const request = f.requests.find(r => r.kind === 'queue-control')!;
    assert.equal(request.action, 'steer'); assert.equal(request.targetId, queued.id); assert.equal(request.activeId, activeId);
    await assert.rejects(d.workbench.call('steerQueued', { workspaceId, promptId: queued.id }), /action to finish/);
    await assert.rejects(d.workbench.call('dropQueued', { workspaceId, promptId: later.id }), /action to finish/);
    assert.equal(d.current().queue.length, 2, 'keep the prompt queued until the host accepts it');
    f.append(String(activeId), { type: 'done', text: 'Finished during acknowledgement' });
    finish!(true); await steering;
    assert.deepEqual(d.current().queue.map(q => q.id), [later.id]);
    assert.equal(d.current().messages.filter(m => m.text === queued.text).length, 1);
    assert.equal(d.current().messages.some(m => m.id === `${queued.id}:reply`), false);
    assert.equal(f.requests.filter(r => r.kind === 'queue-control').length, 1);
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 3, 'steering must not create another executable turn');
    await assert.rejects(d.workbench.call('steerQueued', { workspaceId, promptId: queued.id }), /no longer queued/);
  } finally { await f.close(); }
});

test('rejected queued steering preserves order and releases the action lock for retry', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    await d.workbench.call('send', { workspaceId, text: 'Keep my follow-up' });
    await until(() => d.current().queue.length === 1);
    const queued = structuredClone(d.current().queue);
    f.holdQueueControl(finish => finish(false, 'Attachments must run as a separate turn.'));
    await assert.rejects(d.workbench.call('steerQueued', { workspaceId, promptId: queued[0].id }), /Attachments/);
    assert.deepEqual(d.current().queue, queued);
    await d.workbench.call('steerQueued', { workspaceId, promptId: queued[0].id });
    assert.equal(d.current().queue.length, 0);
    assert.equal(d.current().messages.filter(m => m.text === queued[0].text).length, 1);
  } finally { await f.close(); }
});

test('the queued row restriction blocks stale send and edit while leaving removal available', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    await d.workbench.call('send', { workspaceId, text: 'Review overnight dependency updates' });
    await until(() => d.current().queue.length === 1);
    const promptId = d.current().queue[0]!.id;
    f.append(promptId, { type: 'queue_state', state: 'queued', separateTurn: 'scheduled-task' });
    await until(() => d.current().queue[0]?.separateTurn === 'scheduled-task');

    await assert.rejects(d.workbench.call('steerQueued', { workspaceId, promptId }), /stay queued/);
    await assert.rejects(d.workbench.call('editQueued', { workspaceId, promptId }), /leave this message queued/);
    assert.deepEqual(f.requests.filter(request => request.kind === 'queue-control'), []);
    assert.equal(d.current().queue[0]?.id, promptId);

    await d.workbench.call('dropQueued', { workspaceId, promptId });
    assert.equal(d.current().queue.length, 0);
  } finally { await f.close(); }
});

test('linked reply state disables queued steering and a stale click leaves the message queued once', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Another agent replied (ordinary human text)' });
    await until(() => !!d.current().activeTurnId);
    const first = d.current().activeTurnId!;
    await d.workbench.call('send', { workspaceId, text: 'Keep my follow-up' });
    await until(() => d.current().queue.length === 1);
    const queued = structuredClone(d.current().queue[0]);
    assert.equal(d.current().canSteerQueued, true);
    let refuse!: (accepted: boolean, message?: string, reason?: 'linked-reply' | 'turn-changed') => void;
    f.holdQueueControl(finish => { refuse = finish; });
    const stale = d.workbench.call('steerQueued', { workspaceId, promptId: queued.id, expectedActiveId: first });
    await until(() => !!refuse);

    const linked = uuidv7();
    f.accept({ id: linked, prompt: 'Coordinator follow-up' }, 'queued');
    f.append(first, { type: 'done', text: 'First turn complete' });
    f.append(linked, { type: 'queue_state', state: 'running', steeringBlocked: 'linked-reply' });
    await until(() => d.current().activeTurnId === linked && d.current().queueSteeringBlocked === 'linked-reply');
    assert.equal(d.current().canSteerQueued, false);
    refuse(false, 'The active turn changed.', 'turn-changed');
    await stale;
    await d.workbench.call('steerQueued', { workspaceId, promptId: queued.id, expectedActiveId: first });
    assert.equal(f.requests.filter(request => request.kind === 'queue-control').length, 1);
    assert.deepEqual(d.current().queue, [queued]);
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);

    f.append(linked, { type: 'done', text: 'Linked reply complete' });
    f.append(queued.id, { type: 'queue_state', state: 'running' });
    await until(() => d.current().activeTurnId === queued.id && !d.current().queueSteeringBlocked);
    assert.equal(d.current().canSteerQueued, true);
    await d.workbench.call('steerQueued', { workspaceId, promptId: queued.id, expectedActiveId: first });
    assert.equal(f.requests.filter(request => request.kind === 'queue-control').length, 1);
    assert.equal(f.requests.filter(request => request.kind === 'code' && request.id === queued.id).length, 1);
    assert.equal(d.current().messages.filter(message => message.text === queued.text).length, 1);
  } finally { await f.close(); }
});

test('a newer running state clears a linked reply steering block even after history refresh', async () => {
  const f = await fixture();
  try {
    const linked = uuidv7(), continuationOf = uuidv7();
    const prompt = `Another agent replied: "Reviewer", request ${continuationOf}.`;
    f.accept({ id: linked, prompt }, 'queued');
    f.runs.get(linked)!.agentHandoff = { sender: 'Lucidity', message: prompt, continuationOf };
    f.append(linked, { type: 'delta', text: 'Checking' });

    const d = f.desktop(); await until(() => d.current()?.activeTurnId === linked && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    assert.equal(d.current().queueSteeringBlocked, 'linked-reply');
    assert.equal(d.current().canSteerQueued, false);

    f.append(linked, { type: 'queue_state', state: 'running', steeringBlocked: 'linked-reply' });
    f.append(linked, { type: 'queue_state', state: 'running' });
    await d.workbench.call('activate', { workspaceId });
    assert.equal(d.current().queueSteeringBlocked, undefined);
    assert.equal(d.current().canSteerQueued, true);

    const presence = d.client.presence!;
    const runtime = presence.runtime!;
    f.turnFrame({ ...presence, type: 'presence', runtime: { ...runtime,
      features: runtime.features.filter(feature => feature !== 'steer-unavailable-receipt') } });
    await until(() => d.current().queueSteeringBlocked === 'linked-reply');
    assert.equal(d.current().canSteerQueued, false);
    f.turnFrame({ ...presence, type: 'presence' });
    await until(() => d.current().canSteerQueued === true);

    await d.workbench.call('send', { workspaceId, text: 'Use this new instruction' });
    await until(() => d.current().queue.length === 1);
    const promptId = d.current().queue[0]!.id;
    await d.workbench.call('steerQueued', { workspaceId, promptId, expectedActiveId: linked });
    const result = f.requests.find(request => request.kind === 'queue-control');
    assert.deepEqual([result?.action, result?.targetId, result?.activeId], ['steer', promptId, linked]);
    assert.equal(d.current().messages.filter(message => message.text === 'Use this new instruction').length, 1);
  } finally { await f.close(); }
});

test('queued steering rejects observers, other conversations, held queues, old hosts and ended turns', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const workspaceId = d.current().id, activeId = uuidv7(), promptId = uuidv7();
    f.accept({ id: activeId, prompt: 'Work from mobile' });
    f.accept({ id: promptId, prompt: 'Queued on mobile', afterRequestId: activeId });
    await d.workbench.call('activate', { workspaceId });
    assert.equal(d.current().canSteerQueued, false);
    await assert.rejects(d.workbench.call('steerQueued', { workspaceId, promptId }), /action was not sent/);
    d.client.takeControl(); await until(() => !!d.current().canSteerQueued);
    const other = d.workbench.snapshot.workspaces.find(w => w.repoId === 'unused')!;
    await assert.rejects(d.workbench.call('steerQueued', { workspaceId: other.id, promptId }), /no longer queued/);
    f.append(promptId, { type: 'queue_state', state: 'queued', blockedBy: activeId });
    await until(() => d.current().queuePaused);
    assert.equal(d.current().canSteerQueued, false);
    await assert.rejects(d.workbench.call('steerQueued', { workspaceId, promptId }), /Review/);
    f.append(promptId, { type: 'queue_state', state: 'queued', blockedBy: activeId, paused: true });
    await until(() => !!d.current().queueManuallyPaused);
    assert.equal(d.current().canSteerQueued, false, 'manual pause does not hide a review hold');
    await assert.rejects(d.workbench.call('steerQueued', { workspaceId, promptId }), /Review/);
    f.append(promptId, { type: 'queue_state', state: 'queued' });
    await until(() => !!d.current().canSteerQueued);
    f.setSteeringAvailable(false); await until(() => !d.current().canSteerQueued);
    await assert.rejects(d.workbench.call('steerQueued', { workspaceId, promptId }), /unavailable/);
    f.setSteeringAvailable(true); await until(() => !!d.current().canSteerQueued);
    f.append(activeId, { type: 'done', text: 'Already done' });
    await until(() => !d.current().canSteerQueued);
    await assert.rejects(d.workbench.call('steerQueued', { workspaceId, promptId }), /no running turn/);
    assert.equal(f.requests.some(r => r.kind === 'queue-control'), false);
    assert.equal(d.current().queue[0].id, promptId);
  } finally { await f.close(); }
});

test('queued editing restores original image bytes only after accepted withdrawal', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    const images = [{ mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
    await d.workbench.call('send', { workspaceId, text: 'Keep this screenshot', images });
    await until(() => d.current().queue.length === 1);
    const input = { workspaceId, promptId: d.current().queue[0].id };
    f.holdQueueControl(finish => finish(false, 'This message has already started.'));
    await assert.rejects(d.workbench.call('editQueued', input), /already started/);
    assert.equal(d.current().queue.length, 1);
    let finish!: (accepted: boolean) => void;
    f.holdQueueControl(release => { finish = release; });
    const editing = d.workbench.call('editQueued', input);
    await until(() => !!finish);
    await assert.rejects(d.workbench.call('dropQueued', input), /action to finish/);
    assert.equal(d.current().queue.length, 1);
    finish(true);
    const result = await editing as { text: string; images: unknown };
    assert.deepEqual({ text: result.text, images: result.images }, { text: 'Keep this screenshot', images });
    await until(() => d.current().queue.length === 0);
    assert.deepEqual(f.requests.filter(r => r.kind === 'queue-control').map(r => r.action), ['cancel', 'cancel'], 'local images are not downloaded again');
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 2, 'edit does not submit another turn');
  } finally { await f.close(); }
});

test('editing after reopening fetches missing attachment bytes before withdrawing the queue item', async () => {
  const f = await fixture();
  try {
    const original = f.desktop(); await until(() => !!original.current() && !original.current().historyLoading);
    original.client.takeControl(); await until(() => !!original.current().canSend);
    const workspaceId = original.current().id;
    await original.workbench.call('send', { workspaceId, text: 'Current work' });
    const images = [{ name: 'Screenshot.png', mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
    await original.workbench.call('send', { workspaceId, text: 'Edit after reopening', images });
    await until(() => original.current().queue.length === 1);
    const promptId = original.current().queue[0].id;
    original.workbench.close(); original.client.close();
    const reopened = f.desktop(); await until(() => reopened.current()?.queue.length === 1);
    reopened.client.takeControl(); await until(() => !!reopened.current().canEditQueued);
    const result = await reopened.workbench.call('editQueued', { workspaceId, promptId }) as { text: string; images: unknown };
    assert.deepEqual({ text: result.text, images: result.images }, { text: 'Edit after reopening', images });
    assert.deepEqual(f.requests.filter(r => r.kind === 'queue-control').map(r => r.action), ['draft', 'cancel']);
  } finally { await f.close(); }
});

test('old computers cannot withdraw a queued message for editing', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Current work' });
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Follow-up' });
    await until(() => d.current().queue.length === 1);
    f.setDraftsAvailable(false);
    await until(() => !d.current().canEditQueued);
    await assert.rejects(d.workbench.call('editQueued', { workspaceId: d.current().id, promptId: d.current().queue[0].id }), /Update Lucidity/);
    assert.equal(f.requests.some(r => r.kind === 'queue-control'), false);
  } finally { await f.close(); }
});

test('composer steering targets one active turn without adding executable work', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await assert.rejects(d.workbench.call('steer', { workspaceId, text: 'Correction' }), /no running turn/);
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    const activeId = f.requests.find(r => r.kind === 'code')!.id;
    await d.workbench.call('send', { workspaceId, text: 'Later work' });
    const queue = structuredClone(d.current().queue);
    const second = f.desktop(); await until(() => !!second.current() && !second.current().historyLoading);
    f.append(String(activeId), { type: 'delta', text: 'Original progress' });
    await until(() => d.current().messages.some(m => m.text === 'Original progress'));
    await d.workbench.call('steer', { workspaceId, text: 'Use the existing component' });
    f.append(String(activeId), { type: 'delta', text: 'Corrected progress' });
    await until(() => d.current().messages.some(m => m.text === 'Corrected progress'));
    assert.deepEqual(d.current().queue, queue);
    const correction = f.requests.find(r => r.kind === 'steer')!;
    assert.equal(correction.targetId, activeId);
    assert.equal(correction.prompt, 'Use the existing component');
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 2);
    await d.workbench.refresh();
    assert.equal(d.current().messages.filter(m => m.text === correction.prompt).length, 1);
    await until(() => second.current().messages.some(m => m.text === correction.prompt));
    assert.equal(second.current().messages.filter(m => m.text === correction.prompt).length, 1, 'another client recovers the accepted instruction');
    assert.deepEqual(second.current().messages.slice(-4).map(m => m.text), ['Current work', 'Original progress', correction.prompt, 'Corrected progress']);
    await assert.rejects(second.workbench.call('steer', { workspaceId, text: 'Not in control' }), /action was not sent/);
  } finally { await f.close(); }
});

test('archive requires control, preserves rejected worktrees and removes only the confirmed worktree', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop();
    await until(() => !!d.current()?.messages.length);
    const mainId = d.current().id;
    await assert.rejects(d.workbench.call('archiveWorkspace', { workspaceId: mainId }), /action was not sent/);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await assert.rejects(d.workbench.call('archiveWorkspace', { workspaceId: mainId }), /Main cannot be archived/);
    const otherMain = d.workbench.snapshot.workspaces.find(workspace => workspace.repoId === 'unused')!;
    const other = await d.workbench.call('newTask', { workspaceId: otherMain.id }) as Snapshot;
    const otherId = other.activeId!;
    const created = await d.workbench.call('newTask', { workspaceId: mainId }) as Snapshot;
    const workerId = created.activeId!;
    assert.equal(created.workspaces.find(workspace => workspace.id === workerId)?.canArchive, true);
    f.setArchiveError('Exit this worktree’s terminal before archiving.');
    await assert.rejects(d.workbench.call('archiveWorkspace', { workspaceId: workerId }), /terminal/);
    assert.equal(d.workbench.snapshot.activeId, workerId);
    assert.equal(d.workbench.snapshot.workspaces.find(workspace => workspace.id === workerId)?.canArchive, true);
    f.setArchiveError();
    const archived = await d.workbench.call('archiveWorkspace', { workspaceId: workerId }) as Snapshot;
    assert.equal(archived.workspaces.some(workspace => workspace.id === workerId), false);
    assert.equal(archived.workspaces.some(workspace => workspace.id === otherId), true, 'a partial archive reply preserves other repositories');
    assert.equal(archived.activeId, mainId, 'archiving the active worktree returns to its Main');
    await d.workbench.refresh();
    assert.equal(d.workbench.snapshot.workspaces.some(workspace => workspace.id === workerId), false);
    const requests = f.requests.filter(request => request.kind === 'workspaces' && (request.command as any).action === 'archive');
    assert.equal(requests.length, 2);
    assert.equal((requests[1].command as any).workerId, created.workspaces.find(workspace => workspace.id === workerId)?.workerId);
    f.daemonOffline(); await until(() => !d.current().canSend);
    assert.equal(d.workbench.snapshot.workspaces.find(workspace => workspace.id === otherId)?.canArchive, false);
    await assert.rejects(d.workbench.call('archiveWorkspace', { workspaceId: otherId }), /computer is unavailable.*not been sent/);
  } finally { await f.close(); }
});

for (const confirmation of ['push', 'read', 'later'] as const) test(`Doctor reconciles an archive timeout through ${confirmation} without replay or an error toast`, async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current()?.messages.length);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const created = await d.workbench.call('newTask', { workspaceId: d.current().id }) as Snapshot;
    const worker = created.workspaces.find(workspace => workspace.id === created.activeId)!;
    const request = d.client.request.bind(d.client);
    let archives = 0, reads = 0;
    d.client.request = async input => {
      if (input.kind === 'workspaces' && input.command.action === 'archive') {
        archives++;
        if (confirmation === 'push') {
          f.archiveRemotely(worker.workerId!);
          await until(() => !d.workbench.snapshot.workspaces.some(item => item.id === worker.id));
        } else if (confirmation === 'read') f.workers.find(item => item.workerId === worker.workerId)!.state = 'archived';
        throw new RoomRequestTimeoutError(input);
      }
      if (input.kind === 'workspaces' && input.command.action === 'list') reads++;
      return request(input);
    };
    await d.workbench.call('archiveWorkspace', { workspaceId: worker.id });
    if (confirmation === 'later') {
      await until(() => reads > 0);
      const pending = d.workbench.snapshot.workspaces.find(item => item.id === worker.id)!;
      assert.equal(pending.canArchive, false, 'an uncertain archive cannot be repeated');
      assert.match(pending.composerNotice!, /Doctor/);
      assert.equal(pending.canSend, false);
      f.archiveRemotely(worker.workerId!);
    }
    await until(() => !d.workbench.snapshot.workspaces.some(item => item.id === worker.id));
    assert.equal(archives, 1);
    assert.equal(reads, confirmation === 'push' ? 0 : 1);
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);
  } finally { await f.close(); }
});

for (const cancellation of ['computer', 'confirmation'] as const) test(`Doctor discards an in-flight archive check after ${cancellation}`, async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current()?.messages.length);
    const originalMainId = d.current().id;
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const created = await d.workbench.call('newTask', { workspaceId: d.current().id }) as Snapshot;
    const worker = created.workspaces.find(workspace => workspace.id === created.activeId)!;
    const request = d.client.request.bind(d.client);
    let release: (() => void) | undefined;
    d.client.request = async input => {
      if (input.kind === 'workspaces' && input.command.action === 'archive') throw new RoomRequestTimeoutError(input);
      if (input.kind === 'workspaces' && input.command.action === 'list' && input.command.repoId) {
        await new Promise<void>(resolve => { release = resolve; });
        return { requestId: input.id, kind: 'workspaces', snapshot: { workers: [{ ...f.workers.find(item => item.workerId === worker.workerId)!, state: cancellation === 'computer' ? 'archived' : 'ready' }] } };
      }
      return request(input);
    };
    await d.workbench.call('archiveWorkspace', { workspaceId: worker.id });
    await until(() => !!release);
    if (cancellation === 'computer') {
      f.switchComputer(); await until(() => d.current()?.id !== originalMainId && d.workbench.snapshot.workspaces.some(item => item.workerId === worker.workerId));
    } else {
      f.archiveRemotely(worker.workerId!);
      await until(() => !d.workbench.snapshot.workspaces.some(item => item.workerId === worker.workerId));
    }
    release!();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(d.workbench.snapshot.workspaces.some(item => item.workerId === worker.workerId), cancellation === 'computer');
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);
  } finally { await f.close(); }
});

test('an archive push loads an unopened Main before or without an archive reply', async () => {
  for (const remote of [false, true]) {
    const f = await fixture(true);
    try {
      const d = f.desktop();
      await until(() => !!d.current()?.messages.length);
      d.client.takeControl(); await until(() => !!d.current().canSend);
      const main = d.workbench.snapshot.workspaces.find(workspace => workspace.repoId === 'unused')!;
      const created = await d.workbench.call('newTask', { workspaceId: main.id }) as Snapshot;
      const worker = created.workspaces.find(workspace => workspace.id === created.activeId)!;
      if (remote) f.archiveRemotely(worker.workerId!);
      else await d.workbench.call('archiveWorkspace', { workspaceId: worker.id });
      await until(() => d.workbench.snapshot.activeId === main.id && !!d.workbench.snapshot.workspaces.find(workspace => workspace.id === main.id)?.canSend);
      assert.equal(d.workbench.snapshot.workspaces.some(workspace => workspace.id === worker.id), false);
    } finally { await f.close(); }
  }
});

for (const disconnect of [false, true]) test(`automatic recovery preserves an unsent message when ${disconnect ? 'the connection changes' : 'inspection fails'}`, async () => {
  const f = await fixture(true);
  let release: (() => void) | undefined;
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const id = uuidv7(); f.accept({ id, prompt: 'An uncertain external action' });
    f.append(id, { type: 'error', code: 'interrupted_unknown' });
    await until(() => !!d.current().reviewRequestId);
    f.holdInspection(value => { release = value; });
    const input = { workspaceId: d.current().id, text: 'Continue with the remaining work' };
    const sending = d.workbench.call('send', input);
    const rejected = assert.rejects(sending);
    await until(() => !!release);
    assert.equal(d.current().canSend, false);
    await assert.rejects(d.workbench.call('send', input), /still being sent/);
    if (disconnect) f.switchComputer(); else f.setInspectError('Inspection unavailable');
    release!(); await rejected;
    assert.equal(f.requests.filter(request => request.kind === 'code').length, 0);
    if (!disconnect) {
      assert.equal(d.current().canSend, true);
      assert.equal(d.current().reviewRequestId, id);
      f.setInspectError(); await d.workbench.call('send', input);
      assert.equal(f.requests.filter(request => request.kind === 'code').length, 1);
    }
  } finally { release?.(); await f.close(); }
});


test('composer image steering validates the host and preserves images including image-only input', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    const images = [{ mediaType: 'image/png' as const, dataBase64: 'aGVsbG8=' }];
    f.setImageSteeringAvailable(false);
    await until(() => !d.client.presence?.runtime?.features.includes('steer-images'));
    await assert.rejects(d.workbench.call('steer', { workspaceId, text: 'Look here', images }), /Update Lucidity/);
    assert.equal(f.requests.filter(r => r.kind === 'steer').length, 0);
    f.setImageSteeringAvailable(true);
    await until(() => !!d.client.presence?.runtime?.features.includes('steer-images'));
    await assert.rejects(d.workbench.call('steer', { workspaceId, text: 'Look here', images: Array(7).fill(images[0]) }), /6 supported images/);
    for (const text of ['Look here', '']) await d.workbench.call('steer', { workspaceId, text, images });
    const corrections = f.requests.filter(r => r.kind === 'steer');
    assert.equal(corrections.length, 2);
    assert.deepEqual(corrections.map(r => r.images), [images, images]);
    assert.deepEqual(corrections.map(r => r.prompt), ['Look here', 'Please look at the attached images.']);
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 1);
  } finally { await f.close(); }
});

test('accepted agent handoffs stay selected before the new provider emits a session', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('settings', { workspaceId, provider: 'codex', model: 'gpt-fixture', effort: 'high', permissionMode: 'auto', runCommand: '' });
    await d.workbench.call('send', { workspaceId, text: 'Switch to Codex' });
    assert.equal(d.current().provider, 'codex', 'acceptance does not restore the old Claude session');
    await d.workbench.refresh();
    assert.equal(d.current().provider, 'codex'); assert.equal(d.current().model, 'gpt-fixture');
    const observer = f.desktop(); await until(() => !!observer.current() && !observer.current().historyLoading);
    // History can render before the separate model-preferences request finishes.
    await observer.workbench.refresh();
    assert.equal(observer.current().provider, 'codex', 'reopening recovers the accepted switch from durable history');
    assert.equal(observer.current().model, 'gpt-fixture');
    await d.workbench.call('send', { workspaceId, text: 'Follow up' });
    const followup = f.requests.filter(r => r.kind === 'code').at(-1)!;
    assert.equal(followup.provider, undefined, 'follow-ups leave provider continuation to the daemon');
    assert.equal(followup.handoff, undefined, 'the accepted handoff is not sent again');
    const first = f.requests.find(r => r.kind === 'code')!;
    const sessionId = `lucidity-session:${Buffer.from(JSON.stringify({ provider: 'codex', id: 'new-codex-session' })).toString('base64url')}`;
    f.append(String(first.id), { type: 'done', text: 'Completed with Codex', sessionId });
    await until(() => !d.current().messages.some(message => message.live));
    await d.workbench.refresh();
    assert.equal(d.current().provider, 'codex', 'new session frames outrank a stale checkout session');
    assert.equal(d.current().model, 'gpt-fixture');
    await d.workbench.call('settings', { workspaceId, provider: 'claude', model: 'sonnet', effort: 'high', permissionMode: 'auto', runCommand: '' });
    assert.equal(d.current().provider, 'claude', 'an explicit switch back overrides the current active provider');
    assert.equal(d.current().model, 'sonnet');
  } finally { await f.close(); }
});

test('late model preference reads cannot overwrite a newly saved model or agent', async () => {
  const f = await fixture();
  try {
    let finishInitialPreferences: (() => void) | undefined;
    f.holdModelPreferences(finish => { finishInitialPreferences = finish; });
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await until(() => !!finishInitialPreferences);
    finishInitialPreferences!();
    // Loaded history can render before its preferences reply settles. Finish
    // that refresh so the next one issues the stale read this test must hold.
    await d.workbench.refresh();
    const workspaceId = d.current().id;
    for (const provider of ['claude', 'codex'] as const) {
      let release: (() => void) | undefined;
      f.holdModelPreferences(finish => { release = finish; });
      const reading = d.workbench.refresh(); await until(() => !!release);
      const model = provider === 'claude' ? 'sonnet' : 'gpt-fixture';
      await d.workbench.call('settings', { workspaceId, provider, model, effort: 'low', permissionMode: 'auto', runCommand: '' });
      release!(); await reading;
      assert.equal(d.current().provider, provider);
      assert.equal(d.current().model, model);
      assert.equal(d.current().effort, 'low');
    }
  } finally { await f.close(); }
});

for (const archived of [false, true]) test(`history errors ${archived ? 'are discarded after archive' : 'remain visible for a current worktree'}`, async () => {
  const f = await fixture(true);
  let rejectRead: ((error: Error) => void) | undefined;
  let delay = false;
  try {
    const d = f.desktop('owner', async (_computer, command) => {
      if (delay && command.workerId && command.operation.action === 'info') {
        return await new Promise((_resolve, reject) => { rejectRead = reject; });
      }
      return undefined;
    });
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const created = await d.workbench.call('newTask', { workspaceId: d.current().id }) as Snapshot;
    const worker = created.workspaces.find(workspace => workspace.id === created.activeId)!;
    delay = true;
    const pending = d.workbench.call('activate', { workspaceId: worker.id });
    const outcome = pending.then(() => undefined, error => error);
    await until(() => !!rejectRead);
    if (archived) {
      f.archiveRemotely(worker.workerId!);
      await until(() => !d.workbench.snapshot.workspaces.some(workspace => workspace.id === worker.id));
    }
    rejectRead!(new Error('This worktree is not ready for editing. Restore it or finish its setup first.'));
    const error = await outcome;
    if (archived) assert.equal(error, undefined);
    else assert.match(error.message, /not ready for editing/);
  } finally { await f.close(); }
});


test('batch mode is a queue control on the computer, never a chat message', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'First edit' });
    await d.workbench.call('send', { workspaceId, text: 'Second edit' });
    const original = f.requests.filter(r => r.kind === 'code');
    await until(() => !!d.current().canBatch && d.current().queue.length === 1);
    const set = (mode: 'auto' | 'on' | 'off') => d.workbench.call('setBatchMode', { workspaceId, mode }) as Promise<Snapshot>;
    await requestBatchMode(d.current(), 'on', set);
    const control = f.requests.find(r => r.kind === 'queue-control')!;
    assert.equal(control.action, 'batch-on');
    assert.equal(control.targetId, original[1].id);
    await until(() => d.current().batch?.on === true);
    assert.equal(d.current().batch?.mode, 'on');
    await requestBatchMode(d.current(), 'off', set);
    await until(() => d.current().batch?.on === false);
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 2, 'no instruction message was sent');
    assert.equal(f.requests.some(r => r.kind === 'steer'), false);
    assert.deepEqual(d.current().queue.map(p => p.text), ['Second edit']);
  } finally { await f.close(); }
});

test('shell commands require control, stream in chat, reopen and stop without an AI turn', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const input = { workspaceId: d.current().id, command: 'git status' };
    await assert.rejects(d.workbench.call('shellStart', input), /action was not sent/);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('shellStart', input);
    assert.equal(d.current().messages.find(message => message.shell)?.shell?.command, 'git status');
    f.shellCommands[0]!.output = 'later output';
    await until(() => d.current().messages.some(message => message.shell?.output === 'later output'));
    const reopened = f.desktop(); await until(() => reopened.current()?.messages.some(message => message.shell?.output === 'later output'));
    await d.workbench.call('shellStop', { workspaceId: input.workspaceId, id: f.shellCommands[0]!.id });
    assert.equal(d.current().messages.find(message => message.shell)?.shell?.state, 'cancelled');
    assert.equal(f.requests.some(request => request.kind === 'code' || request.kind === 'steer'), false);
  } finally { await f.close(); }
});

test('a Worker checks its fixed revision before dispatching a shell command', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', true);
  preloadWorkers(f, 1);
  try {
    const { client, workbench } = f.desktop();
    const workerId = f.workers[0].workerId;
    const worker = () => workbench.snapshot.workspaces.find(workspace => workspace.workerId === workerId);
    await until(() => !!worker());
    const workspaceId = worker()!.id;
    await workbench.call('activate', { workspaceId });
    client.takeControl(); await until(() => !!worker()?.canSend);
    await workbench.call('shellStart', { workspaceId, command: 'git status' });
    assert.equal(worker()?.messages.find(message => message.shell)?.shell?.command, 'git status');
    const scoped = f.requests.filter(request => request.kind === 'workspace-io')
      .map(request => request.command as { workerId?: string; operation: { action: string; expectedRevision?: string } })
      .filter(request => ['shellReceipt', 'shellStart'].includes(request.operation.action));
    assert.deepEqual(scoped.map(request => [request.workerId, request.operation.action, request.operation.expectedRevision]),
      [[workerId, 'shellReceipt', '0'], [workerId, 'shellStart', '0']]);
    assert.equal(f.shellCommands.length, 1);
  } finally { await f.close(); }
});

test('a lost shell acknowledgement is reconciled from saved output without executing twice', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const original = d.client.request.bind(d.client);
    d.client.request = async input => {
      const result = await original(input);
      if (input.kind === 'workspace-io' && input.command.operation.action === 'shellStart') throw new RoomRequestTimeoutError(input);
      return result;
    };
    await d.workbench.call('shellStart', { workspaceId: d.current().id, command: 'git status' });
    assert.equal(f.shellCommands.length, 1);
    await until(() => d.current().messages.filter(message => message.shell).length === 1);
    assert.equal(f.requests.filter(request => request.kind === 'workspace-io' && (request.command as { operation: { action: string } }).operation.action === 'shellStart').length, 1);
  } finally { await f.close(); }
});

test('late shell output clears an uncertain delivery only for the exact command, without replay', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', true), store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, () => true, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    const original = d.client.request.bind(d.client);
    let starts = 0;
    d.client.request = async input => {
      if (input.kind === 'workspace-io' && input.command.operation.action === 'shellStart') {
        starts++;
        throw new RoomRequestTimeoutError(input);
      }
      return original(input);
    };
    await d.workbench.call('shellStart', { workspaceId, command: 'git pull' });
    const warning = () => d.current().messages.find(message => message.delivery?.label.includes('uncertain'));
    await until(() => !!warning());
    const id = warning()!.delivery!.id;
    assert.equal(d.current().canSend, true);
    await d.workbench.call('send', { workspaceId, text: 'Continue the conversation' });
    assert.ok(f.requests.some(request => request.kind === 'code' && request.prompt === 'Continue the conversation'));
    const record: ShellCommand = { id: uuidv7(), command: 'git pull', output: 'Updated', state: 'done',
      exitCode: 0, startedAt: Date.now(), truncated: false };
    f.shellCommands.push(record);
    await d.workbench.call('activate', { workspaceId });
    assert.ok(warning(), 'another invocation with the same text is not a receipt');
    f.shellCommands.push({ ...record, id });
    await d.workbench.call('activate', { workspaceId });
    await until(() => !warning());
    assert.equal(d.current().messages.find(message => message.shell?.id === id)?.shell?.exitCode, 0);
    assert.equal((await store.list(JSON.stringify(['owner', 'host-one']))).length, 0);
    assert.equal(starts, 1);
  } finally { await f.close(); }
});

test('older computers retain shell intent and explain managed installation without submitting to a model', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('shellStart', { workspaceId: d.current().id, command: 'git status' });
    assert.match(d.current().messages.find(message => message.delivery)?.delivery?.label ?? '', /managed Lucidity updater/);
    assert.equal(f.requests.some(request => request.kind === 'code'), false);
  } finally { await f.close(); }
});

test('document messages retain bytes and filenames through queueing and draft restoration', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const files = [{ name: 'Report.pdf', mediaType: 'application/pdf', dataBase64: 'JVBERg==' }];
    const input = { workspaceId: d.current().id, text: '', files };
    await d.workbench.call('send', { workspaceId: input.workspaceId, text: 'Working' });
    await d.workbench.call('send', input);
    const request = f.requests.filter(r => r.kind === 'code').at(-1)!;
    assert.deepEqual(request.files, files);
    assert.equal(request.prompt, 'Please read the attached files.');
    assert.deepEqual(d.current().queue.at(-1)?.fileNames, ['Report.pdf']);
    const draft = await d.workbench.call('editQueued', { workspaceId: input.workspaceId, promptId: String(request.id) }) as { files: unknown };
    assert.deepEqual(draft.files, files);
    const before = f.requests.length;
    await assert.rejects(d.workbench.call('steer', input), /Press Enter/);
    await assert.rejects(d.workbench.call('send', { ...input, files: Array(6).fill(files[0]), images: [{ mediaType: 'image/png', dataBase64: 'eA==' }] }), /up to 6/);
    assert.equal(f.requests.length, before, 'invalid attachments never reach the computer');
  } finally { await f.close(); }
});

test('desktop document upload recovers a stored chunk after the relay disconnects', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop();
    await until(() => !!d.current()?.messages.length);
    f.setImageUploadsAvailable();
    await until(() => d.client.presence?.runtime?.features.includes('file-upload') === true);
    const workspaceId = d.current().id;
    const stage = (command: import('./documentTypes.js').DocumentStageCommand) =>
      d.workbench.call('stageDocument', { workspaceId, command });
    const { fileId } = await stage({ action: 'start', name: 'skills-lock.json', mediaType: 'application/json', size: 4 }) as { fileId: string };
    await stage({ action: 'chunk', fileId, offset: 0, base64: 'e30gIA==' });
    const request = d.client.request.bind(d.client);
    const offsets: number[] = [];
    let stored = 0, starts = 0;
    d.client.request = async input => {
      if (input.kind !== 'file-upload') return request(input);
      const { command } = input;
      assert.equal(command.fileId, fileId);
      if (command.action === 'start') starts++;
      if (command.action === 'chunk') {
        offsets.push(command.offset);
        stored += Buffer.from(command.base64, 'base64').length;
        if (command.offset === 0) {
          const disconnected = new Promise<void>(resolve => {
            let lost = false;
            const detach = d.client.subscribe(event => {
              if (event.type !== 'connection') return;
              if (!event.connected) { lost = true; resolve(); }
              if (lost && event.presence) {
                detach();
                f.daemonOnline();
              }
            });
          });
          f.disconnect();
          await disconnected;
          throw new Error('Connection interrupted.');
        }
      }
      return { requestId: input.id, kind: 'file-upload',
        receipt: { fileId, offset: stored, ready: command.action === 'finish', chunkBytes: 2 } };
    };
    const result = await stage({ action: 'finish', fileId }) as { document: { fileId: string } };
    assert.equal(result.document.fileId, fileId);
    assert.equal(starts, 2);
    assert.deepEqual(offsets, [0, 2]);
    assert.equal(stored, 4);
    assert.equal(f.requests.some(r => r.kind === 'code'), false, 'only file operations are retried');
  } finally {
    await f.close();
  }
});

test('uploaded documents survive the outbox, reopening and queue editing without downloading bytes', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.setImageUploadsAvailable(); await until(() => d.client.presence?.runtime?.features.includes('file-upload') === true);
    const workspaceId = d.current().id;
    const { fileId } = await d.workbench.call('stageDocument', { workspaceId, command: { action: 'start', name: 'Models.ppt', mediaType: 'application/vnd.ms-powerpoint', size: 3 } }) as { fileId: string };
    await d.workbench.call('stageDocument', { workspaceId, command: { action: 'chunk', fileId, offset: 0, base64: 'YWJj' } });
    const { document } = await d.workbench.call('stageDocument', { workspaceId, command: { action: 'finish', fileId } }) as { document: import('./documentTypes.js').UploadedDocument };
    await d.workbench.call('send', { workspaceId, text: 'Working' });
    await until(() => !!d.current().hasActiveTurn && !!d.current().canSend);
    f.holdAcceptance();
    await d.workbench.call('send', { workspaceId, text: '', uploadedFiles: [document] });
    await until(() => f.requests.filter(r => r.kind === 'code').length >= 2);
    const request = f.requests.filter(r => r.kind === 'code').at(-1)!;
    assert.deepEqual(request.uploadedFiles, [fileId]);
    assert.equal(request.files, undefined);
    assert.equal(request.prompt, 'Please read the attached files.');
    assert.deepEqual(d.current().queue.at(-1)?.fileNames, ['Models.ppt']);
    const saved = await store.list(JSON.stringify(['owner', 'host-one']));
    assert.deepEqual((saved[0] as any).uploadedDocuments, [document]);
    d.workbench.close(); d.client.close();
    const reopened = f.desktop('owner', undefined, undefined, store);
    await until(() => !!reopened.current()?.queue.some(q => q.id === request.id));
    assert.deepEqual(reopened.current().queue.at(-1)?.fileNames, ['Models.ppt']);
    f.resumeAcceptance(); reopened.client.takeControl();
    await until(() => !!reopened.current()?.queue.some(q => q.id === request.id && !q.pending));
    reopened.workbench.close(); reopened.client.close();
    const third = f.desktop('owner'); await until(() => !!third.current() && !third.current().historyLoading);
    third.client.takeControl(); await until(() => !!third.current().canSend);
    const before = f.requests.length;
    const draft = await third.workbench.call('editQueued', { workspaceId, promptId: String(request.id) }) as { uploadedFiles: unknown };
    assert.deepEqual(draft.uploadedFiles, [document]);
    const editing = f.requests.slice(before);
    assert.ok(editing.some(r => r.kind === 'queue-control' && r.includeUploadedFiles === true));
    assert.ok(!editing.some(r => r.kind === 'file-upload' && (r.command as any).action !== 'start'), 'edit only verifies existing metadata');
    await assert.rejects(third.workbench.call('send', { workspaceId, text: 'Wrong account', uploadedFiles: [{ ...document, identity: 'other' }] }), /different computer or account/);
    await assert.rejects(third.workbench.call('send', { workspaceId, text: '/clear', uploadedFiles: [document] }), /normal message/);
    await assert.rejects(third.workbench.call('send', { workspaceId, text: 'Too many', uploadedFiles: Array(6).fill(document), images: [{ mediaType: 'image/png', dataBase64: 'eA==' }] }), /up to 6/);
  } finally { await f.close(); }
});

test('durable delivery retries lost sends with one ID, then removes the saved outbox receipt', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    // Taking control can cancel the observer's startup reads. Check only errors
    // emitted during delivery, after that connection transition has finished.
    d.events.length = 0;
    f.holdAcceptance();
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Deliver once' });
    await until(() => f.requests.filter(r => r.kind === 'code').length >= 2);
    const sent = f.requests.filter(r => r.kind === 'code');
    assert.equal(new Set(sent.map(r => r.id)).size, 1);
    assert.match(d.current().messages.find(m => m.delivery)?.delivery?.label ?? '', /Sending to Fixture host/);
    assert.equal(d.current().messages.find(m => m.delivery)?.delivery?.transient, true, 'a plain send is held back by the screen');
    assert.equal(d.current().queue.length, 0, 'unconfirmed work is not shown as queued');
    f.resumeAcceptance();
    await until(() => !d.current().messages.some(m => m.delivery));
    assert.equal(f.runs.size, 2, 'one original fixture plus exactly one delivered turn');
    await until(() => d.current().canSend === true);
    assert.deepEqual(d.events.filter(e => e.type === 'hostError'), []);
  } finally { await f.close(); }
});

test('durable follow-ups stay in the queue through delivery, reopen and predecessor completion', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Current work' });
    await until(() => !!d.current().canSend && !!d.current().hasActiveTurn);
    const active = f.requests.filter(r => r.kind === 'code').at(-1)!;
    f.holdAcceptance(); d.events.length = 0;
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Keep this follow-up queued',
      images: [{ name: 'Screenshot.png', mediaType: 'image/png', dataBase64: 'aGVsbG8=' }] });
    const queued = d.current().queue.at(-1)!;
    assert.equal(queued.text, 'Keep this follow-up queued');
    assert.equal(queued.pending, true);
    assert.equal(queued.imageCount, 1);
    assert.match(queued.delivery!.label, /Sending to Fixture host/);
    assert.equal(d.events.some(e => e.type === 'snapshot' && e.snapshot.workspaces.some(w => w.messages.some(m => m.text === queued.text))), false);
    await assert.rejects(d.workbench.call('editQueued', { workspaceId: d.current().id, promptId: queued.id }), /Waiting for the computer/);
    f.append(String(active.id), { type: 'done', text: 'Finished current work' });
    await d.workbench.refresh();
    assert.equal(d.current().queue.at(-1)?.id, queued.id, 'delivery placement does not move when the predecessor finishes');
    d.workbench.close(); d.client.close();
    const reopened = f.desktop('owner', undefined, undefined, store);
    await until(() => !!reopened.current()?.queue.some(q => q.id === queued.id));
    assert.equal(reopened.current().messages.some(m => m.text === queued.text), false);
    f.resumeAcceptance(); reopened.client.takeControl();
    await until(() => reopened.current().queue.some(q => q.id === queued.id && !q.pending));
    f.append(queued.id, { type: 'queue_state', state: 'running' });
    await until(() => reopened.current().messages.some(m => m.text === queued.text));
    assert.equal(reopened.current().queue.some(q => q.id === queued.id), false);
    assert.equal(reopened.current().messages.filter(m => m.text === queued.text).length, 1);
  } finally { await f.close(); }
});

for (const interruption of ['finish', 'computer', 'account', 'rejection', 'remove'] as const)
test(`online image persists before upload and survives ${interruption}`, async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  const identity = JSON.stringify(['owner', 'host-one']);
  const images = [{ name: 'Screenshot.png', mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
  try {
    const d = f.desktop('owner', undefined, undefined, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.setImageUploadsAvailable(); await until(() => !!d.client.presence?.runtime?.features.includes('chat-attachments'));
    const request = d.client.request.bind(d.client);
    let release: (() => void) | undefined;
    let stored = 0;
    const sends = () => f.requests.filter(r => r.kind === 'code');
    d.client.request = async input => {
      if (input.kind !== 'file-upload') return request(input);
      const { command } = input;
      if (command.action === 'chunk') stored += Buffer.from(command.base64, 'base64').length;
      if (command.action === 'finish' && !release) {
        await new Promise<void>(resolve => { release = resolve; });
        if (interruption === 'finish') throw Error('Connection interrupted.');
        if (interruption === 'rejection') throw Error('Image rejected.');
      }
      return { requestId: input.id, kind: 'file-upload',
        receipt: { fileId: command.fileId, offset: stored, ready: command.action === 'finish' } };
    };
    const workspaceId = d.current().id;
    const sending = d.workbench.call('send', { workspaceId, text: 'Look at this', images });
    await until(() => !!release);
    const [saved] = await store.list(identity);
    assert.ok(saved && 'unsent' in saved && saved.unsent);
    assert.deepEqual(saved.request.images, images);
    const id = saved.request.id;
    await sending;
    const echo = () => d.current().messages.filter(m => m.text === 'Look at this');
    assert.equal(echo()[0]?.delivery?.id, id);
    assert.equal(echo()[0]?.images?.[0].dataUrl, 'data:image/png;base64,aGVsbG8=');
    assert.equal(sends().length, 0);
    if (interruption === 'finish') {
      f.daemonOffline(); await until(() => !!d.current().canQueue);
      f.holdAcceptance();
      let checked = false;
      f.onDeliveryCheck(finish => { checked = true; finish('accepted'); });
      release!();
      f.daemonOnline();
      await until(() => checked && !echo().some(m => m.delivery));
      assert.equal(echo().length, 1);
      assert.deepEqual(sends().map(r => r.id), [id]);
      assert.equal(sends()[0]?.images, undefined);
      assert.equal((sends()[0]?.uploadedImages as string[]).length, 1);
      assert.deepEqual(await store.list(identity), []);
    } else if (interruption === 'remove') {
      assert.equal(echo()[0]?.delivery?.removable, true);
      await d.workbench.call('discardDelivery', { workspaceId, id });
      release!();
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(echo().length, 0);
      assert.equal(sends().length, 0);
      assert.deepEqual(await store.list(identity), []);
    } else if (interruption === 'rejection') {
      release!();
      await until(() => !!echo()[0]?.delivery?.retryable);
      assert.match(echo()[0]!.delivery!.label, /Image rejected/);
      assert.equal(sends().length, 0);
      await d.workbench.call('retryDelivery', { workspaceId, id });
      await until(() => sends().length === 1);
      assert.equal(sends()[0]?.id, id);
    } else {
      if (interruption === 'computer') {
        f.switchComputer(); await until(() => d.client.presence?.computer?.id === 'host-two');
      } else d.setAccount('another');
      release!();
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(sends().length, 0);
      assert.deepEqual(await store.list(identity), [saved]);
      assert.equal(d.current()?.messages.some(m => m.delivery?.id === id) ?? false, false);
    }
  } finally { await f.close(); }
});

test('sustained image timeouts back off without asking for a second Send or letting a follow-up overtake', async t => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  const images = [{ mediaType: 'image/png', dataBase64: 'eA==' }];
  const attempts: number[] = [];
  const prepare = ImageUploads.prototype.prepare;
  t.mock.method(ImageUploads.prototype, 'prepare', async function(this: ImageUploads, photos: Parameters<typeof prepare>[0]) {
    attempts.push(Date.now());
    if (attempts.length <= 6) throw new AttachmentConnectionError(undefined, true);
    return prepare.call(this, photos);
  });
  try {
    const d = f.desktop('owner', undefined, undefined, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.setImageUploadsAvailable(); await until(() => !!d.client.presence?.runtime?.features.includes('image-uploads'));
    const workspaceId = d.current().id;
    f.daemonOffline(); await until(() => !!d.current().canQueue);
    await d.workbench.call('send', { workspaceId, text: 'Photo', images });
    await d.workbench.call('send', { workspaceId, text: 'Follow-up' });
    const ids = d.current().queue.map(row => row.id);
    f.daemonOnline();
    await until(() => attempts.length >= 6);
    const pending = d.current().queue[0]?.delivery;
    assert.equal(pending?.id, ids[0]);
    assert.equal(pending?.retryable, false);
    assert.equal(pending?.removable, true);
    assert.doesNotMatch(pending!.label, /try send|not sent/i);
    assert.ok(attempts[5]! - attempts[4]! >= 150, 'retries back off beyond the 30ms base');
    const sent = () => f.requests.filter(request => request.kind === 'code');
    assert.equal(sent().length, 0);
    await until(() => sent().length === 2);
    assert.deepEqual(sent().map(request => request.id), ids);
    assert.equal(sent()[1]?.afterRequestId, ids[0]);
  } finally { await f.close(); }
});

test('prepared images use small wire references while the durable outbox and local echo retain original bytes', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.setImageUploadsAvailable(); await until(() => d.client.presence?.runtime?.features.includes('image-uploads') === true);
    const images = [{ name: 'Screenshot.png', mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
    await d.workbench.call('prepareImages', { workspaceId: d.current().id, images });
    f.holdAcceptance();
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Prepared image', images });
    await until(() => f.requests.some(request => request.kind === 'code'));
    const request = f.requests.find(request => request.kind === 'code')!;
    assert.equal(request.images, undefined);
    assert.equal((request.uploadedImages as string[]).length, 1);
    assert.equal(d.current().messages.find(m => m.text === 'Prepared image')?.images?.[0].dataUrl, 'data:image/png;base64,aGVsbG8=');
    const saved = await store.list(JSON.stringify(['owner', 'host-one']));
    assert.equal(saved.length, 1);
    assert.deepEqual((saved[0] as any).previewImages, images);
  } finally { await f.close(); }
});

test('image sends appear with delivery status while local persistence is pending and cannot dispatch early', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  const put = store.put.bind(store); let release!: () => void;
  store.put = async record => { await new Promise<void>(resolve => { release = resolve; }); await put(record); };
  try {
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const sending = d.workbench.call('send', { workspaceId: d.current().id, text: 'Image is visible before the disk write',
      images: [{ name: 'Screenshot.png', mediaType: 'image/png', dataBase64: 'aGVsbG8=' }] });
    await until(() => !!release && d.current().messages.some(m => m.text === 'Image is visible before the disk write' && !!m.delivery));
    const message = d.current().messages.find(m => m.delivery)!;
    assert.equal(message.images?.[0].dataUrl, 'data:image/png;base64,aGVsbG8=');
    await d.workbench.refresh();
    d.workbench.reconcile();
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(f.requests.filter(request => request.kind === 'code').length, 0, 'a snapshot refresh cannot dispatch an unsaved turn');
    release(); await sending;
    await until(() => f.requests.some(request => request.kind === 'code'));
    assert.equal(d.current().messages.filter(m => m.text === message.text).length, 1);
  } finally { await f.close(); }
});

test('failed queued delivery keeps recovery actions in the queue', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Current work' });
    await until(() => !!d.current().canSend && !!d.current().hasActiveTurn);
    f.resetConversation('new-conversation');
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Unsent follow-up' });
    await until(() => !!d.current().queue.some(q => q.delivery?.retryable));
    const queued = d.current().queue.find(q => q.delivery)!;
    assert.match(queued.delivery!.label, /conversation changed/);
    assert.match(d.current().composerNotice ?? '', /saved message in the queue/);
    assert.equal(d.current().messages.some(m => m.text === queued.text), false);
    await d.workbench.call('discardDelivery', { workspaceId: d.current().id, id: queued.id });
    assert.equal(d.current().queue.some(q => q.id === queued.id), false);
  } finally { await f.close(); }
});

test('saved delivery survives reopening, waits for control, and keeps document bytes', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance();
    const files = [{ name: 'Report.pdf', mediaType: 'application/pdf', dataBase64: 'JVBERg==' }];
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Read it', files });
    await until(() => f.requests.some(r => r.kind === 'code'));
    const sent = f.requests.filter(r => r.kind === 'code').at(-1)!;
    d.workbench.close(); d.client.close();
    const reopened = f.desktop('owner', undefined, undefined, store);
    await until(() => reopened.current()?.messages.some(m => m.delivery) ?? false);
    const before = f.requests.filter(r => r.kind === 'code').length;
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(f.requests.filter(r => r.kind === 'code').length, before, 'observer never resends');
    f.resumeAcceptance(); reopened.client.takeControl();
    await until(() => f.runs.has(String(sent.id)));
    assert.deepEqual(f.requests.filter(r => r.kind === 'code').at(-1)?.files, files);
    assert.equal(f.requests.filter(r => r.kind === 'code').at(-1)?.id, sent.id);
    await until(() => !reopened.current().messages.some(m => m.delivery));
  } finally { await f.close(); }
});

for (const lookupFails of [false, true]) test(`a saved send becomes actionable after reopening when ${lookupFails ? 'receipt checks fail' : 'the relay drops the send'}`, async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const directory = await mkdtemp(join(tmpdir(), 'desktop-delivery-recovery-'));
  const openStore = () => new FileDeliveryStore(directory, {
    available: async () => true,
    encrypt: async value => Buffer.from(Buffer.from(value).toString('base64')),
    decrypt: async value => Buffer.from(value.toString(), 'base64').toString(),
  });
  const identity = JSON.stringify(['owner', 'host-one']);
  const text = '  Preserve  these spaces\nAnd this line.  ';
  const codeSends = () => f.requests.filter(request => request.kind === 'code');
  try {
    const store = openStore();
    const d = f.desktop('owner', undefined, undefined, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance();
    await d.workbench.call('send', { workspaceId: d.current().id, text });
    await until(() => codeSends().length === 1);
    f.onDeliveryCheck(finish => finish(undefined, undefined, 'Connection lost'));
    const [pending] = await store.list(identity);
    const id = pending!.request.id;
    f.daemonOffline();
    await until(() => d.current().messages.some(message => message.delivery?.label.includes('reconnect')));
    d.workbench.close(); d.client.close();

    const reopenedStore = openStore();
    const reopened = f.desktop('owner', undefined, undefined, reopenedStore);
    if (!lookupFails) {
      f.onDeliveryCheck();
      f.holdAcceptance();
    }
    await until(() => reopened.current()?.messages.some(message => message.delivery?.id === id) ?? false);
    reopened.client.takeControl();
    await until(() => reopened.current().messages.some(message => message.delivery?.retryable));
    assert.equal(reopened.current().canSend, false, 'new messages wait behind the saved prompt');
    assert.match(reopened.current().composerNotice ?? '', /saved message above/);
    assert.equal(f.runs.has(id), false);
    const [failed] = await reopenedStore.list(identity);
    assert.ok(failed?.error, 'a second reopen preserves the recovery state');
    assert.equal(codeSends().length, lookupFails ? 1 : 5, 'the first send goes out at once; every later dispatch is bounded and requires a receipt check');

    f.onDeliveryCheck(); f.resumeAcceptance();
    if (lookupFails) {
      await reopened.workbench.call('discardDelivery', { workspaceId: reopened.current().id, id });
      assert.equal(reopened.current().canSend, true);
    } else {
      await reopened.workbench.call('retryDelivery', { workspaceId: reopened.current().id, id });
      await until(() => f.runs.has(id) && !!reopened.current().canSend);
      assert.deepEqual(new Set(codeSends().map(request => request.id)), new Set([id]));
      assert.deepEqual(new Set(codeSends().map(request => request.prompt)), new Set([text]));
    }
    assert.deepEqual(await reopenedStore.list(identity), []);
  } finally { await f.close(); await rm(directory, { recursive: true, force: true }); }
});

test('a failed Desktop outbox write leaves the draft with the caller and sends nothing', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  store.put = async () => { throw new Error('fixture disk failure'); };
  try {
    const desktop = f.desktop('owner', undefined, undefined, store);
    await until(() => !!desktop.current() && !desktop.current().historyLoading);
    desktop.client.takeControl();
    await until(() => !!desktop.current().canSend);
    await assert.rejects(desktop.workbench.call('send', {
      workspaceId: desktop.current().id, text: 'Preserve the draft',
    }), /draft is kept/);
    assert.equal(f.requests.filter(request => request.kind === 'code').length, 0);
    assert.equal(desktop.current().messages.some(message => message.text === 'Preserve the draft'), false);
    assert.deepEqual(await store.list(JSON.stringify(['owner', 'host-one'])), []);
  } finally { await f.close(); }
});

test('a lost acceptance is recovered after reopening without another send', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  const lines: string[] = [];
  const write = (line: string) => lines.push(line);
  let originalTick = 100, reopenedTick = 1000;
  const originalTrace = createCodeTurnTrace('desktop', true, { write, now: () => originalTick++ });
  const reopenedTrace = createCodeTurnTrace('desktop', true, { write, now: () => reopenedTick++ });
  try {
    const d = f.desktop('owner', undefined, undefined, store, originalTrace);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance();
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Already on the computer' });
    await until(() => f.requests.some(r => r.kind === 'code'));
    const sent = f.requests.filter(r => r.kind === 'code').at(-1)!;
    d.workbench.close(); d.client.close();
    f.accept(sent);
    const before = f.requests.filter(r => r.kind === 'code').length;
    let releaseHistory: (() => void) | undefined;
    f.holdHistory(release => { releaseHistory = release; });
    const reopened = f.desktop('owner', undefined, undefined, store, reopenedTrace);
    await until(() => !!releaseHistory && f.requests.some(request => request.kind === 'workspaces' &&
      (request.command as { action?: string; requestId?: string }).action === 'delivery-status' &&
      (request.command as { requestId?: string }).requestId === sent.id && !reopened.current()?.messages.some(message => message.delivery)));
    assert.deepEqual(await store.list(JSON.stringify(['owner', 'host-one'])), [], 'the receipt clears the outbox with history still held');
    releaseHistory!();
    await until(() => reopened.current()?.hasActiveTurn === true);
    const unrelated = uuidv7();
    f.accept({ id: unrelated, prompt: 'Started on another device' });
    f.append(unrelated, { type: 'delta', text: 'Unrelated reply' });
    f.append(String(sent.id), { type: 'delta', text: 'Recovered reply' });
    f.append(String(sent.id), { type: 'delta', text: ' continues' });
    await until(() => reopened.current().messages.some(m => m.text === 'Recovered reply continues') &&
      reopened.current().messages.some(m => m.text === 'Unrelated reply'));
    assert.equal(f.requests.filter(r => r.kind === 'code').length, before);
    assert.equal(reopened.current().messages.some(m => m.delivery), false);

    const records = lines.map(line => JSON.parse(line.slice(CODE_TURN_TRACE_PREFIX.length)) as CodeTurnTraceRecord);
    assert.ok(records.every(row => row.requestId === sent.id));
    const attempt = records.find(row => row.stage === 'transport_attempt')!;
    const accepted = records.find(row => row.stage === 'acceptance_observed')!;
    const deltas = records.filter(row => row.stage === 'desktop_first_delta');
    assert.ok(attempt && accepted);
    assert.notEqual(attempt.process, accepted.process);
    assert.equal(records.filter(row => row.stage === 'transport_attempt').length, 1);
    assert.equal(records.find(row => row.stage === 'delivery_status_accepted')?.process, accepted.process);
    assert.deepEqual(deltas.map(row => row.process), [accepted.process]);

    const summaryScript = fileURLToPath(new URL('../../../scripts/summarize-code-turn-trace.mjs', import.meta.url));
    const report = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', summaryScript], {
      input: lines.join('\n'), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    }));
    assert.deepEqual(report.milliseconds['first transport attempt to observed acceptance'], { n: 0, p50: null, p95: null });
    const localDeltaMs = deltas[0]!.monotonicMs - accepted.monotonicMs;
    assert.deepEqual(report.milliseconds['observed acceptance to first streamed delta'],
      { n: 1, p50: localDeltaMs, p95: localDeltaMs });
  } finally { await f.close(); }
});

test('a send the computer has not confirmed waits through failed receipt checks and offline periods before going out again', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const codeSends = () => f.requests.filter(r => r.kind === 'code');
  const lines: string[] = [];
  let tick = 0;
  const trace = createCodeTurnTrace('desktop', true, { write: line => lines.push(line), now: () => tick++ });
  try {
    const d = f.desktop('owner', undefined, undefined, undefined, trace); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance();
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Keep this message safe' });
    await until(() => codeSends().length === 1);
    f.onDeliveryCheck(finish => finish(undefined, undefined, 'Connection lost'));
    await until(() => f.requests.some(r => r.kind === 'workspaces' && (r.command as any)?.action === 'delivery-status'));
    assert.equal(codeSends().length, 1, 'failed lookup never authorizes another send');
    f.daemonOffline();
    await until(() => d.current().messages.some(m => m.delivery?.label.includes('reconnect')));
    f.onDeliveryCheck();
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.equal(codeSends().length, 1);
    f.daemonOnline();
    await until(() => codeSends().length >= 2);
    f.resumeAcceptance();
    await until(() => !d.current().messages.some(m => m.delivery));
    assert.equal(new Set(codeSends().map(r => r.id)).size, 1);
    const id = codeSends()[0]!.id;
    assert.ok(lines.every(line => !line.includes('Keep this message safe')));
    const records = lines.map(line => JSON.parse(line.slice(CODE_TURN_TRACE_PREFIX.length)) as CodeTurnTraceRecord);
    assert.ok(records.every(row => row.requestId === id));
    assert.deepEqual(records.slice(0, 5).map(row => row.stage), [
      'submit_received', 'outbox_save_start', 'outbox_saved', 'transport_attempt', 'socket_write',
    ]);
    const attempts = records.filter(row => row.stage === 'transport_attempt');
    assert.deepEqual(attempts.map(row => row.attempt), attempts.map((_, i) => i + 1));
    assert.equal(attempts.length, codeSends().length);
    assert.equal(records.filter(row => row.stage === 'acceptance_observed').length, 1);
  } finally { await f.close(); }
});

test('a first send goes out without asking the computer for a receipt', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.onDeliveryCheck(finish => finish(undefined, undefined, 'Connection lost'));
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'No lookup needed' });
    await until(() => !d.current().messages.some(m => m.delivery) && f.requests.some(r => r.kind === 'code'));
    assert.equal(f.requests.some(r => r.kind === 'workspaces' && (r.command as any)?.action === 'delivery-status'), false);
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 1);
  } finally { await f.close(); }
});

test('a missing receipt from before a reconnect cannot replay a turn accepted in the meantime', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, undefined, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    let stale: (() => void) | undefined;
    f.holdAcceptance();
    f.onDeliveryCheck(finish => { stale = () => finish('missing'); });
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Check before retrying' });
    await until(() => !!stale);
    f.daemonOffline(); await until(() => !!d.current().canQueue);
    let checked = false;
    f.onDeliveryCheck(finish => { checked = true; finish('accepted'); });
    f.daemonOnline(); await until(() => !!d.workbench.snapshot.workReady);
    stale!();
    await until(() => checked && !d.current().messages.some(message => message.delivery));
    assert.equal(f.requests.filter(request => request.kind === 'code').length, 1);
    assert.deepEqual(await store.list(JSON.stringify(['owner', 'host-one'])), []);
  } finally { await f.close(); }
});

test('messages written while the computer is away are saved in order and upload photos at delivery', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.setImageUploadsAvailable(); await until(() => d.client.presence?.runtime?.features.includes('image-uploads') === true);
    f.daemonOffline(); await until(() => d.current().canQueue === true);
    assert.equal(d.current().canSend, false);
    assert.match(d.current().composerNotice ?? '', /send when it is back/);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Look at this', images: [{ mediaType: 'image/png', dataBase64: 'eA==' }] });
    await d.workbench.call('send', { workspaceId, text: 'Removed before it left' });
    await d.workbench.call('send', { workspaceId, text: 'Then fix it' });
    const identity = JSON.stringify(['owner', 'host-one']);
    const saved = await store.list(identity) as any[];
    assert.deepEqual(saved.map(item => item.unsent), [true, true, true]);
    assert.deepEqual(d.current().queue.map(row => row.id), saved.map(item => item.request.id));
    assert.equal(d.current().queue[0]?.imageCount, 1);
    assert.equal(d.current().messages.some(message => message.delivery), false);
    assert.equal(f.requests.some(r => r.kind === 'code' || r.kind === 'file-upload'), false);
    const removed = d.current().queue.find(prompt => prompt.text === 'Removed before it left')!;
    assert.equal(removed.delivery?.removable, true);
    assert.match(removed.delivery!.label, /to reconnect/);
    assert.equal(removed.delivery!.transient, undefined, 'waiting for the computer is shown at once');
    await d.workbench.call('discardDelivery', { workspaceId, id: removed.id });
    f.daemonOnline();
    await until(() => f.requests.filter(r => r.kind === 'code').length >= 2);
    await until(() => !d.current().messages.some(m => m.delivery) && !d.current().queue.some(p => p.delivery));
    const sent = f.requests.filter(r => r.kind === 'code') as any[];
    assert.deepEqual(sent.map(r => r.prompt), ['Look at this', 'Then fix it']);
    assert.equal(sent[0].images, undefined);
    assert.equal(sent[0].uploadedImages.length, 1);
    assert.equal(sent[1].afterRequestId, sent[0].id);
    assert.ok(f.requests.findIndex(r => r.kind === 'file-upload') < f.requests.findIndex(r => r.kind === 'code'));
    assert.deepEqual(await store.list(identity), []);
  } finally { await f.close(); }
});

test('delivery lookup cannot send into a newly selected computer', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    let release: (() => void) | undefined;
    f.holdAcceptance();
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Only host one' });
    await until(() => f.requests.some(r => r.kind === 'code'));
    f.onDeliveryCheck(finish => { release = () => finish('missing'); });
    await until(() => !!release);
    f.switchComputer(); await until(() => d.client.presence?.computer?.id === 'host-two');
    release!(); await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 1, 'the retry never reaches the new computer');
    assert.equal((await store.list(JSON.stringify(['owner', 'host-one']))).length, 1);
    assert.equal((await store.list(JSON.stringify(['owner', 'host-two']))).length, 0);
  } finally { await f.close(); }
});

test('changed conversation stops delivery and lets the user remove the saved message', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.resetConversation('new-conversation');
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Old conversation' });
    await until(() => d.current().messages.some(m => m.delivery?.retryable));
    const delivery = d.current().messages.find(m => m.delivery)!.delivery!;
    assert.match(delivery.label, /conversation changed/);
    assert.equal([...f.runs.values()].some(run => run.prompt === 'Old conversation'), false, 'the computer never accepted it');
    await d.workbench.call('discardDelivery', { workspaceId: d.current().id, id: delivery.id });
    assert.equal(d.current().messages.some(m => m.delivery), false);
    assert.equal(d.current().canSend, true);
    assert.deepEqual(await store.list(JSON.stringify(['owner', 'host-one'])), []);
  } finally { await f.close(); }
});

test('delivery storage failure keeps the draft and never sends', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  try {
    const store: DeliveryStore = { list: async () => [], remove: async () => {}, put: async () => { throw new Error('Disk full'); } };
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await assert.rejects(d.workbench.call('send', { workspaceId: d.current().id, text: 'Keep draft' }), /draft is kept/);
    assert.equal(f.requests.some(r => r.kind === 'code'), false);
    assert.equal(d.current().messages.some(m => m.text === 'Keep draft'), false);
    assert.equal(d.current().canSend, true);
  } finally { await f.close(); }
});

for (const difference of ['none', 'prompt', 'file bytes'] as const) test(`recovery delivery verifies ${difference === 'none' ? 'matching input' : `conflicting ${difference}`} before deleting its outbox draft`, async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  let release: (() => void) | undefined;
  try {
    const d = f.desktop('owner', undefined, undefined, store); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const interrupted = uuidv7();
    f.accept({ id: interrupted, prompt: 'Interrupted work' });
    f.append(interrupted, { type: 'error', code: 'interrupted_unknown', message: 'Review this turn.' });
    await until(() => d.current().reviewRequestId === interrupted);
    f.holdAcceptance();
    const files = [{ name: 'Report.pdf', mediaType: 'application/pdf', dataBase64: 'JVBERg==' }];
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'My recovery instruction', files });
    await until(() => f.requests.some(request => request.kind === 'code'));
    const sent = f.requests.find(request => request.kind === 'code')!;
    const identity = JSON.stringify(['owner', 'host-one']);
    const original = (await store.list(identity))[0]!;
    f.onDeliveryCheck(finish => { release = () => finish('accepted'); });
    f.accept({ ...sent, ...(difference === 'prompt' ? { prompt: 'Recovery from another device' } : {}),
      ...(difference === 'file bytes' ? { files: [{ ...files[0], dataBase64: 'b3RoZXI=' }] } : {}) });
    await d.workbench.call('activate', { workspaceId: d.current().id });
    await until(() => !!release);
    assert.deepEqual((await store.list(identity))[0]?.request, original.request, 'pushed frames and history cannot confirm shared recovery IDs');
    assert.ok(d.current().messages.some(message => message.delivery));
    release!();
    if (difference === 'none') {
      await until(() => !d.current().messages.some(message => message.delivery));
      assert.deepEqual(await store.list(identity), []);
    } else {
      await until(() => d.current().messages.some(message => message.delivery?.label.includes('different message')));
      const saved = (await store.list(identity))[0]!;
      assert.deepEqual(saved.request, original.request, 'a conflicting recovery preserves the exact original text and bytes');
      assert.ok(d.current().messages.some(message => message.text === 'My recovery instruction' && message.delivery?.retryable));
      assert.equal(f.requests.filter(request => request.kind === 'code').length, 1, 'conflicting recovery is never replayed');
    }
  } finally { release?.(); await f.close(); }
});

test('Doctor serializes new command intent while durable persistence is pending', async () => {
  const f = await fixture(true), store = new MemoryDeliveryStore();
  let release: (() => void) | undefined;
  try {
    f.onDoctor(() => {});
    const d = f.desktop('owner', undefined, () => true, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const put = store.put.bind(store);
    store.put = async item => { await new Promise<void>(resolve => { release = resolve; }); await put(item); };
    const first = d.workbench.call('shellStart', { workspaceId: d.current().id, command: 'first' });
    await until(() => !!release);
    await assert.rejects(d.workbench.call('shellStart', { workspaceId: d.current().id, command: 'second' }), /already waiting/);
    release!(); await first;
    const saved = await store.list(JSON.stringify(['owner', 'host-one']));
    assert.equal(saved.length, 1);
    assert.equal(saved[0]!.request.kind, 'shell');
    assert.equal(f.shellCommands.length, 0);
  } finally { release?.(); await f.close(); }
});

test('Doctor preserves shell intent and pending chat across offline recovery and app restart, executing once', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true), store = new MemoryDeliveryStore();
  try {
    const repairs: string[] = [];
    f.onDoctor(request => { repairs.push(request.id); });
    const d = f.desktop('owner', undefined, () => true, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance();
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Keep this pending message' });
    await d.workbench.call('shellStart', { workspaceId: d.current().id, command: 'git status' });
    assert.equal(repairs.length, 1);
    const identity = JSON.stringify(['owner', 'host-one']);
    assert.equal((await store.list(identity)).length, 2);
    f.daemonOffline(); await until(() => d.client.presence?.daemonConnected === false);
    assert.match(d.current().messages.find(message => message.text === '!git status')?.delivery?.label ?? '', /reconnect/);
    d.workbench.close(); d.client.close();
    const reopened = f.desktop('owner', undefined, () => true, store);
    await until(() => !!reopened.current() && !reopened.current().historyLoading);
    assert.equal(f.shellCommands.length, 0);
    f.setShellSupport(true);
    await until(() => f.shellCommands.length === 1);
    assert.equal(f.shellCommands[0]!.id, repairs[0]);
    await until(() => reopened.current().messages.some(message => !!message.shell));
    assert.equal((await store.list(identity)).filter(item => item.request.kind === 'code').length, 1);
    f.daemonOnline(); await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(f.shellCommands.length, 1);
  } finally { await f.close(); }
});

test('Doctor never replays uncertain execution and isolates a saved command from another account/computer', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', true), store = new MemoryDeliveryStore();
  try {
    const d = f.desktop('owner', undefined, () => true, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const original = d.client.request.bind(d.client);
    d.client.request = async input => {
      if (input.kind === 'workspace-io' && input.command.operation.action === 'shellStart') throw new RoomRequestTimeoutError(input);
      return original(input);
    };
    await d.workbench.call('shellStart', { workspaceId: d.current().id, command: 'side effects' });
    await until(() => d.current().messages.some(message => message.delivery?.label.includes('uncertain')));
    const saved = await store.list(JSON.stringify(['owner', 'host-one']));
    assert.equal(saved.length, 1);
    d.workbench.close(); d.client.close();
    const another = f.desktop('someone-else', undefined, () => true, store);
    await until(() => !!another.current() && !another.current().historyLoading);
    assert.equal(another.current().messages.some(message => message.text === '!side effects'), false);
    f.switchComputer();
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(f.shellCommands.length, 0);
    assert.equal((await store.list(JSON.stringify(['owner', 'host-one']))).length, 1);
  } finally { await f.close(); }
});

for (const change of ['revision', 'worktree'] as const) test(`Doctor refuses a saved command after its ${change} changes`, async () => {
  const f = await fixture(true), store = new MemoryDeliveryStore();
  try {
    f.onDoctor(() => {});
    const d = f.desktop('owner', undefined, () => true, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('shellStart', { workspaceId: d.current().id, command: 'must not run' });
    const identity = JSON.stringify(['owner', 'host-one']), saved = (await store.list(identity))[0]!;
    d.workbench.close(); d.client.close();
    await store.put(change === 'revision' ? { ...saved, revision: 'another-revision' } : { ...saved, request: { ...saved.request, workerId: uuidv7(), checkout: undefined } } as typeof saved);
    f.setShellSupport(true);
    const next = f.desktop('owner', undefined, () => true, store);
    await until(() => !!next.current() && !next.current().historyLoading);
    next.client.takeControl();
    await until(() => next.current().messages.some(message => message.delivery?.label.includes('changed')));
    assert.equal(f.shellCommands.length, 0);
    assert.equal((await store.list(identity)).length, 1);
  } finally { await f.close(); }
});

test('one submission crosses signed capability recovery and lost acknowledgement with one real shell side effect', async () => {
  // Runtime imports avoid coupling the Electron compilation to daemon Node type baselines.
  const daemon = (file: string) => import(new URL(`../../daemon/src/${file}.ts`, import.meta.url).href);
  const [{ UpdateService }, { UpdateJournal }, { WorkAdmission }, { RuntimeStore }, { ShellCommands }] = await Promise.all([
    daemon('updates/service'), daemon('updates/journal'), daemon('updates/admission'), daemon('runtimeStore'), daemon('editor/shellCommands'),
  ]);
  const root = await mkdtemp(join(tmpdir(), 'doctor-flow-')), f = await fixture(true);
  const store = new MemoryDeliveryStore(), runtime = new RuntimeStore(join(root, 'runtime.sqlite'));
  const admission = new WorkAdmission(); admission.resume();
  const shell = new ShellCommands(runtime, admission);
  const journal = new UpdateJournal(join(root, 'updates'), { version: '1.0.0', stateEpoch: 1, channel: 'stable' });
  const key = generateKeyPairSync('ed25519'), now = Date.now();
  const platform = `${process.platform}-${process.arch}`;
  const artifact = (version: string) => ({ version, stateEpoch: 1, updateProtocol: 1, nodeMinimum: '22.13.0', platforms: [platform],
    archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`, integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100 });
  const catalog = { schema: 2, channel: 'stable', sequence: 1, issuedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 86400_000).toISOString(),
    minimumVersion: '1.0.0', withdrawnVersions: [], distributionPaused: false, serverProtocols: [1], rollout: { percent: 100, salt: 'doctor' },
    clients: [{ id: 'desktop', generation: 1, platform: process.platform === 'win32' ? 'windows' : 'macos', appVersion: '1.0.0', protocols: [1], minimumDaemon: '1.0.0', recommendedDaemon: '1.0.0', supported: true }],
    daemons: ['1.0.0', '1.1.0'].map((version, i) => ({ artifact: artifact(version), clientProtocols: [1], serverProtocols: [1], features: i ? ['shell-commands', 'shell-receipts'] : ['ask'] })),
  };
  const payload = Buffer.from(JSON.stringify(catalog)), keys = { release: key.publicKey.export({ type: 'spki', format: 'pem' }).toString() };
  const signed = JSON.stringify({ keyId: 'release', payload: payload.toString('base64'), signature: sign(null, payload, key.privateKey).toString('base64') });
  journal.acceptManifest(signed, keys, now);
  let version = '1.0.0', activations = 0;
  const host = { hasProcess: true, ready: true,
    start: async (next: string) => { version = next; activations++; },
    quiesce: async () => { await admission.pause(); },
    stop: async () => { assert.equal(admission.activeCount, 0); assert.equal(admission.accepting, false); },
    resume: async () => { admission.resume(); if (version === '1.1.0') f.setShellSupport(true); },
  };
  const service = new UpdateService({ journal, host, keys, now: () => now,
    environment: () => ({ managed: true, platform, nodeVersion: process.versions.node, updateProtocol: 1, rolloutBucket: 0 }),
    binding: () => ({ accountId: 'owner', computerId: 'host-one' }),
    liveCapabilities: () => ({ computerId: 'host-one', features: version === '1.1.0' ? ['shell-commands', 'shell-receipts'] : [] }),
    fetchCatalog: async () => signed, prepare: async () => {},
  });
  let finish: (() => void) | undefined = admission.enter();
  const repairs: Promise<void>[] = [];
  try {
    f.onDoctor(request => { repairs.push(service.receiveDoctor({ ...request, accountId: 'owner', deviceId: 'device', releaseId: 'desktop' })); });
    f.onShell(op => op.action === 'shellList' ? shell.list('workspace', '0') : op.action === 'shellReceipt'
      ? shell.receipt('workspace', root, '0', op.id, op.command) : shell.start('workspace', root, '0', op.id, op.command));
    const d = f.desktop('owner', undefined, () => true, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const original = d.client.request.bind(d.client);
    d.client.request = async input => {
      const result = await original(input);
      if (input.kind === 'workspace-io' && input.command.operation.action === 'shellStart') throw new RoomRequestTimeoutError(input);
      return result;
    };
    // Use the real native shell on both OSes, with Node providing the same append operation.
    const script = join(root, 'append once.cjs');
    await writeFile(script, "require('node:fs').appendFileSync('once.txt', 'x');");
    const quote = (value: string) => process.platform === 'win32'
      ? `'${value.replaceAll("'", "''")}'` : `'${value.replaceAll("'", "'\\''")}'`;
    const command = `${process.platform === 'win32' ? '& ' : ''}${quote(process.execPath)} ${quote(script)}`;
    await d.workbench.call('shellStart', { workspaceId: d.current().id, command });
    await until(() => service.doctorStates()[0]?.phase === 'waiting_for_work');
    assert.equal(activations, 0);
    assert.equal((await store.list(JSON.stringify(['owner', 'host-one']))).length, 1);
    finish!(); finish = undefined;
    await Promise.all(repairs);
    // Allow for a cold PowerShell startup and the next receipt poll on Windows CI.
    await until(() => d.current().messages.some(message => message.shell?.state === 'done'), process.platform === 'win32' ? 1500 : 300);
    assert.equal(await readFile(join(root, 'once.txt'), 'utf8'), 'x');
    assert.equal(activations, 1);
    assert.equal(service.doctorStates()[0]?.phase, 'ready');
    assert.equal((await store.list(JSON.stringify(['owner', 'host-one']))).length, 0);
    assert.equal(f.requests.filter(request => request.kind === 'workspace-io' && (request.command as any).operation.action === 'shellStart').length, 1);
  } finally {
    finish?.(); await Promise.allSettled(repairs); await f.close(); shell.close(); runtime.close(); await service.stop(); journal.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('announcement discovery reads selected conversations without opening them or starting work', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const active = d.workbench.snapshot.activeId;
    const ids = d.workbench.snapshot.workspaces.map(w => w.id);
    f.failUnusedHistory();
    const result = await d.workbench.call('announcementTargets', { workspaceIds: ids }) as { workspaces: any[]; errors: Record<string, string> };
    assert.equal(result.workspaces.length, 2);
    assert.equal(Object.keys(result.errors).length, 1, 'unavailable history is reported per recipient');
    assert.equal(d.workbench.snapshot.activeId, active);
    assert.equal(d.workbench.snapshot.workspaces.find(w => w.repoId === 'unused')?.opened, false);
    assert.equal(f.requests.some(r => r.kind === 'code'), false);
    await assert.rejects(d.workbench.call('announcementTargets', { workspaceIds: ['unknown'] }), /Select Main/);
    await assert.rejects(d.workbench.call('announcementTargets', { workspaceIds: Array(101).fill(ids[0]) }), /100/);
  } finally { await f.close(); }
});

test('announcements retain send control, selected scope, queued delivery and interrupted-run inspection', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const input = { workspaceId: d.current().id, text: 'Check what survived and resume.' };
    await assert.rejects(d.workbench.call('sendAnnouncement', input), /action was not sent/);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    for (const text of [' ', '/clear', '!git status', 'x'.repeat(6001)])
      await assert.rejects(d.workbench.call('sendAnnouncement', { ...input, text }), /normal message/);
    const interrupted = uuidv7();
    f.accept({ id: interrupted, prompt: 'Unfinished task' });
    f.append(interrupted, { type: 'error', code: 'interrupted_unknown', message: 'Review this turn.' });
    await until(() => !!d.current().reviewRequestId);
    f.setInspectError('Inspection unavailable');
    await assert.rejects(d.workbench.call('sendAnnouncement', input), /Inspection unavailable/);
    assert.equal(f.requests.some(r => r.kind === 'code'), false);
    f.setInspectError();
    const first = await d.workbench.call('sendAnnouncement', input) as { requestId: string };
    const sent = f.requests.find(r => r.kind === 'code')!;
    assert.equal(sent.id, first.requestId);
    assert.equal(sent.repoId, 'repo');
    assert.equal(sent.prompt, input.text);
    assert.equal(sent.recoveryOf, interrupted);
    assert.ok(sent.recoveryReviewId);
    const second = await d.workbench.call('sendAnnouncement', { ...input, text: 'Keep the existing scope.' }) as { requestId: string };
    assert.notEqual(second.requestId, first.requestId);
    const followup = f.requests.filter(r => r.kind === 'code').at(-1)!;
    assert.equal(followup.afterRequestId, first.requestId);
    assert.equal(followup.queue, true);
  } finally { await f.close(); }
});

test('announcements save one durable delivery while receipt is pending', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance();
    const input = { workspaceId: d.current().id, text: 'Continue carefully.' };
    const result = await d.workbench.call('sendAnnouncement', input) as { requestId: string };
    await until(() => d.current().messages.some(m => m.delivery?.id === result.requestId));
    assert.equal(d.current().messages.find(m => m.delivery?.id === result.requestId)?.delivery?.retryable, false);
    await assert.rejects(d.workbench.call('sendAnnouncement', input), /still being sent/);
    assert.equal(f.requests.filter(r => r.kind === 'code').length, 1);
  } finally { await f.close(); }
});


test('replies persist their source through sending and history and reject unsupported or unavailable references', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    const result = await d.workbench.call('messageSource', { workspaceId, messageId: `${f.initial}:user` }) as import('@lucidity/shared').ConversationSourceResult;
    assert.equal(result.status, 'available');
    if (result.status !== 'available') throw new Error('Missing source');
    const input = { workspaceId, text: 'Explain that message', replyTo: result.source };
    f.setReplySourceAvailable(false);
    await assert.rejects(d.workbench.call('send', input), /original message/);
    f.setReplySourceAvailable(true); f.setRepliesAvailable(false);
    await until(() => d.current().messageReplyAvailability === 'unsupported');
    await assert.rejects(d.workbench.call('send', input), /Update Lucidity/);
    f.omitRuntime();
    await until(() => d.current().messageReplyAvailability === 'checking');
    await assert.rejects(d.workbench.call('messageSource', { workspaceId, source: result.source }), /Waiting for your computer/);
    await assert.rejects(d.workbench.call('send', input), /Waiting for your computer/);
    f.daemonOffline();
    await until(() => d.current().messageReplyAvailability === 'offline');
    await assert.rejects(d.workbench.call('messageSource', { workspaceId, source: result.source }), /Reconnect/);
    assert.equal(f.requests.some(request => request.kind === 'code' && request.prompt === input.text), false);
    f.setRepliesAvailable(true); await until(() => d.current().messageReplyAvailability === 'available');
    await d.workbench.call('send', input);
    const sent = f.requests.find(request => request.kind === 'code' && request.prompt === input.text)!;
    assert.deepEqual(sent.replyTo, result.source);
    f.append(String(sent.id), { type: 'done', text: 'Explained' });
    await d.workbench.refresh();
    assert.deepEqual(d.current().messages.find(message => message.text === input.text)?.replyTo, result.source);
  } finally { await f.close(); }
});


test('a durable tagged reply waits for live capability metadata after it is saved', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', false, true);
  const store = new MemoryDeliveryStore();
  const put = store.put.bind(store);
  let finishSave: (() => void) | undefined;
  store.put = async delivery => {
    await new Promise<void>(resolve => { finishSave = resolve; });
    await put(delivery);
  };
  try {
    const d = f.desktop('owner', undefined, undefined, store);
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    const source = await d.workbench.call('messageSource', { workspaceId, messageId: `${f.initial}:user` }) as import('@lucidity/shared').ConversationSourceResult;
    assert.equal(source.status, 'available');
    if (source.status !== 'available') throw new Error('Missing source');
    const text = 'Keep the reference through reconnect';
    const sent = d.workbench.call('send', { workspaceId, text, replyTo: source.source });
    await until(() => !!finishSave);
    f.omitRuntime(); await until(() => d.current().messageReplyAvailability === 'checking');
    finishSave!(); await sent;
    assert.equal(f.requests.some(request => request.kind === 'code' && request.prompt === text), false);
    assert.equal(d.current().messages.find(message => message.text === text)?.delivery?.retryable, false);
    f.daemonOnline();
    await until(() => f.requests.some(request => request.kind === 'code' && request.prompt === text));
    assert.deepEqual(f.requests.find(request => request.kind === 'code' && request.prompt === text)?.replyTo, source.source);
  } finally { finishSave?.(); await f.close(); }
});

test('Stop gives immediate feedback, retries lost delivery and shares repeated clicks until confirmation', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Work' });
    await until(() => !!d.current().hasActiveTurn);
    let attempts = 0;
    f.onCancel(id => { if (++attempts === 2) f.append(id, { type: 'cancelled' }); });
    const stop = d.workbench.call('stop', { workspaceId: d.current().id });
    assert.equal(d.current().stopping, true);
    assert.equal(d.current().composerNotice, 'Stopping…');
    assert.equal(d.current().hasActiveTurn, true, 'must not claim stopped before confirmation');
    const again = d.workbench.call('stop', { workspaceId: d.current().id });
    await Promise.all([stop, again]);
    assert.equal(attempts, 2, 'one initial send and one automatic retry');
    const cancels = f.requests.filter(r => r.kind === 'cancel');
    assert.equal(cancels[0]!.id, cancels[1]!.id);
    assert.equal(cancels[0]!.targetId, cancels[1]!.targetId);
    assert.equal(d.current().stopping, false);
    assert.equal(d.current().hasActiveTurn, false);
  } finally { await f.close(); }
});

for (const outcome of ['done', 'offline', 'computer'] as const) test(`pending Stop settles on ${outcome} without claiming a different result`, async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Work' });
    await until(() => !!d.current().hasActiveTurn);
    f.onCancel(() => {});
    const stop = d.workbench.call('stop', { workspaceId: d.current().id });
    const settled = outcome === 'done' ? stop : assert.rejects(stop, /confirmed|changed/);
    await until(() => f.requests.some(r => r.kind === 'cancel'));
    const target = String(f.requests.find(r => r.kind === 'cancel')!.targetId);
    if (outcome === 'done') f.append(target, { type: 'done', text: 'Finished before Stop' });
    else if (outcome === 'offline') f.daemonOffline();
    else f.switchComputer();
    await settled;
    assert.equal(d.current()?.stopping ?? false, false);
    if (outcome === 'done') assert.equal(d.current().messages.at(-1)?.text, 'Finished before Stop');
  } finally { await f.close(); }
});

test('queue reorder waits for authoritative positions, rejects stale moves and sends after the new tail', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    const send = (text: string) => d.workbench.call('send', { workspaceId, text });
    await send('Current work'); await send('First'); await send('Second');
    const ids = () => d.current().queue.map(row => row.id);
    const [a, b] = ids();
    const agentHandoff = { sender: 'Lucidity', message: 'Another agent replied', continuationOf: uuidv7() };
    f.runs.get(a)!.agentHandoff = agentHandoff;
    await d.workbench.call('activate', { workspaceId });
    assert.deepEqual(d.current().queue[0].agentHandoff, agentHandoff);
    for (const method of ['editQueued', 'steerQueued'])
      await assert.rejects(d.workbench.call(method, { workspaceId, promptId: a }), /separate turn/);
    const args = { workspaceId, expectedOrder: [a, b], targetId: a };
    const move = () => d.workbench.call('reorderQueued', args);
    const controls = () => f.requests.filter(r => r.kind === 'queue-control');
    await assert.rejects(move(), /updated computer/);
    f.advertiseReorder();
    f.append(a, { type: 'queue_state', state: 'queued', queuePosition: 0 });
    await until(() => d.current().queue[0]?.queuePosition === 0);
    assert.equal(d.current().canReorderQueue, false);
    f.append(b, { type: 'queue_state', state: 'queued', queuePosition: 1 });
    await until(() => d.current().queue[1]?.queuePosition === 1);
    // Older desktop protocol builds must never offer or send a downgraded control.
    if (!HarnessRequestSchema.safeParse({ id: uuidv7(), kind: 'queue-control', action: 'reorder',
      expectedOrder: [a, b], targetId: a }).success) {
      assert.equal(d.current().canReorderQueue, false);
      await assert.rejects(move(), /updated computer/);
      assert.equal(controls().length, 0);
      return;
    }
    await until(() => !!d.current().canReorderQueue);
    await assert.rejects(d.workbench.call('reorderQueued', { ...args, expectedOrder: [b, a] }), /changed/);
    assert.equal(controls().length, 0);
    let finish!: (accepted: boolean, message?: string) => void;
    f.holdQueueControl(release => { finish = release; });
    const rejected = move();
    await until(() => !!finish);
    assert.deepEqual(ids(), [a, b]);
    assert.equal(d.current().canReorderQueue, false);
    await assert.rejects(send('Race'), /still being sent/);
    finish(false, 'Queue changed');
    await assert.rejects(rejected, /Queue changed/);
    assert.deepEqual(ids(), [a, b]);
    f.muteQueuePush();
    const original = d.client.request.bind(d.client);
    let apply = false;
    d.client.request = async input => {
      if (input.kind !== 'queue-control') return original(input);
      if (apply) await original(input);
      throw new RoomRequestTimeoutError(input);
    };
    await assert.rejects(move(), /Could not confirm/);
    assert.deepEqual(ids(), [a, b]);
    apply = true;
    await move();
    assert.equal(controls().length, 2, 'one rejection and one confirmed write, no replay');
    assert.deepEqual(controls()[1].expectedOrder, [a, b]);
    assert.equal('beforeId' in controls()[1], false);
    assert.deepEqual(ids(), [b, a]);
    assert.deepEqual(d.current().queue[1].agentHandoff, agentHandoff);
    assert.equal(controls()[1].targetId, a);
    assert.equal(controls()[1].senderKind, 'human');
    assert.equal(d.current().hasActiveTurn, true);
    await send('Third');
    assert.equal(f.requests.find(r => r.prompt === 'Third')?.afterRequestId, a);
  } finally { await f.close(); }
});

test('queue pause is acknowledged, survives history reload and rejects conflicting actions', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    await d.workbench.call('send', { workspaceId, text: 'Next work' });
    await until(() => d.current().queue.length === 1);
    const queuedId = d.current().queue[0].id;
    assert.equal(d.current().queueManuallyPaused, false);
    let finish!: (accepted: boolean, message?: string) => void;
    f.holdQueueControl(release => { finish = release; });
    const pausing = d.workbench.call('setQueuePaused', { workspaceId, paused: true });
    await until(() => !!finish);
    assert.equal(d.current().queueManuallyPaused, false);
    await assert.rejects(d.workbench.call('setQueuePaused', { workspaceId, paused: true }), /action to finish/);
    await assert.rejects(d.workbench.call('dropQueued', { workspaceId, promptId: queuedId }), /action to finish/);
    finish(true); await pausing;
    assert.equal(d.current().queueManuallyPaused, true);
    assert.equal(d.current().queuePaused, true);
    assert.equal(d.current().hasActiveTurn, true, 'pause leaves the current turn running');
    assert.equal(d.current().queue[0].id, queuedId);
    const observer = f.desktop(); await until(() => !!observer.current() && !observer.current().historyLoading);
    assert.equal(observer.current().queueManuallyPaused, true, 'fresh clients get the durable state');
    assert.equal(observer.current().canPauseQueue, false);
    await assert.rejects(observer.workbench.call('setQueuePaused', { workspaceId, paused: false }), /action was not sent|control/i);
    assert.equal(d.current().canSteerQueued, true, 'manual sending stays available while paused');
    f.holdQueueControl(release => release(false, 'Try again'));
    await assert.rejects(d.workbench.call('setQueuePaused', { workspaceId, paused: false }), /Try again/);
    assert.equal(d.current().queueManuallyPaused, true);
    await d.workbench.call('setQueuePaused', { workspaceId, paused: false });
    assert.equal(d.current().queuePaused, false);
    f.setQueuePauseAvailable(false);
    await until(() => !d.current().canPauseQueue);
    await assert.rejects(d.workbench.call('setQueuePaused', { workspaceId, paused: true }), /Update Lucidity/);
  } finally { await f.close(); }
});

test('manual queued sending preserves the pause and the remaining queue', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    await d.workbench.call('send', { workspaceId, text: 'Keep waiting' });
    await d.workbench.call('setQueuePaused', { workspaceId, paused: true });
    assert.equal(d.current().canSend, true, 'the composer can still submit new messages');
    await d.workbench.call('send', { workspaceId, text: 'Send this correction now' });
    const [waiting, selected] = d.current().queue;
    assert.equal(d.current().canSteerQueued, true);
    await d.workbench.call('steerQueued', { workspaceId, promptId: selected.id });
    assert.deepEqual(d.current().queue.map(prompt => prompt.id), [waiting.id]);
    assert.equal(d.current().queueManuallyPaused, true);
    assert.equal(d.current().queueBlocked, false);
    assert.equal(d.current().messages.filter(message => message.text === selected.text).length, 1);
    assert.deepEqual(f.requests.filter(request => request.kind === 'queue-control').map(request => request.action), ['pause', 'steer']);
  } finally { await f.close(); }
});

test('notification recovery probes work admission with a read, never retrying a user action', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const requests: string[] = []; let paused = true;
    d.client.request = async input => {
      requests.push(input.kind);
      if (paused) throw Object.assign(new Error('Update underway'), { code: 'daemon_updating' });
      return { kind: 'repos', repos: [], requestId: input.id };
    };
    assert.deepEqual(await d.workbench.call('notificationHealth'), { available: false, issue: 'daemon_updating' });
    paused = false;
    assert.deepEqual(await d.workbench.call('notificationHealth'), { available: true });
    assert.deepEqual(requests, ['repos', 'repos']);
    d.setWorkReady(false);
    assert.deepEqual(await d.workbench.call('notificationHealth'), { available: false });
    assert.equal(requests.length, 2);
  } finally { await f.close(); }
});

for (const outcome of ['unavailable', 'legacy-unavailable', 'accepted', 'timeout', 'other-rejection', 'strict'] as const) test(`composer steering queues only a confirmed unavailable turn: ${outcome}`, async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    const targetId = String(f.requests.find(r => r.kind === 'code')!.id);
    const original = d.client.request.bind(d.client);
    if (outcome === 'legacy-unavailable') {
      const features = d.client.presence!.runtime!.features;
      features.splice(features.indexOf('steer-unavailable-receipt'), 1);
    }
    let attempts = 0;
    d.client.request = async input => {
      if (input.kind !== 'steer') return original(input);
      attempts++;
      if (outcome === 'accepted') return original(input);
      if (outcome === 'timeout') throw new RoomRequestTimeoutError(input);
      return { kind: 'control', requestId: input.id, accepted: false, message: outcome === 'other-rejection'
        ? 'Attachment access denied.' : 'This turn cannot accept a correction now. Queue a new message instead.' };
    };
    const images = [{ name: 'Screenshot.png', mediaType: 'image/png', dataBase64: 'aGVsbG8=' }];
    const sending = d.workbench.call('steer', { workspaceId, text: 'Use this screenshot', images, queueIfUnavailable: outcome !== 'strict' });
    // A lost reply is checked against history quietly rather than rejected.
    if (outcome === 'unavailable' || outcome === 'accepted' || outcome === 'timeout') await sending;
    else await assert.rejects(sending);
    if (outcome === 'timeout') await until(() => !d.current().messages.some(message => message.delivery));
    assert.equal(attempts, 1, 'never retry the steering mutation');
    const followups = f.requests.filter(r => r.kind === 'code' && r.id !== targetId);
    assert.equal(followups.length, Number(outcome === 'unavailable'));
    if (outcome === 'unavailable') {
      assert.equal(followups[0].prompt, 'Use this screenshot');
      assert.equal(followups[0].afterRequestId, targetId);
      assert.deepEqual(followups[0].images, images);
      assert.equal(d.current().queue.filter(item => item.text === 'Use this screenshot').length, 1);
      assert.equal(d.current().messages.filter(item => item.text === 'Use this screenshot').length, 0, 'the rejected provisional correction is removed');
    }
    assert.equal(d.current().messages.some(message => message.delivery), false);
  } finally { await f.close(); }
});

test('composer steering sends normally if its target finished before the command arrived', async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    const targetId = String(f.requests.find(r => r.kind === 'code')!.id);
    f.append(targetId, { type: 'done', text: 'Finished' });
    await until(() => !d.current().hasActiveTurn);
    await d.workbench.call('steer', { workspaceId, text: 'One more thing', queueIfUnavailable: true });
    assert.equal(f.requests.filter(r => r.kind === 'steer').length, 0);
    const followup = f.requests.filter(r => r.kind === 'code').at(-1)!;
    assert.equal(followup.prompt, 'One more thing');
    assert.equal(followup.afterRequestId, undefined);
  } finally { await f.close(); }
});

for (const accepted of [true, false]) test(`steering appears before its ${accepted ? 'acceptance' : 'rejection'} and leaves no duplicate`, async () => {
  const f = await fixture();
  let finish: ((accepted: boolean) => void) | undefined;
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    const targetId = String(f.requests.find(r => r.kind === 'code')!.id);
    f.append(targetId, { type: 'delta', text: 'Before' });
    await until(() => d.current().messages.some(m => m.text === 'Before'));
    f.holdSteer(release => { finish = release; });
    const sending = d.workbench.call('steer', { workspaceId, text: 'Correction', images: [{ mediaType: 'image/png', dataBase64: 'aGVsbG8=' }] });
    const outcome = accepted ? sending : assert.rejects(sending, /Steering rejected/);
    await until(() => !!finish);
    await until(() => d.current().messages.some(m => m.text === 'Correction' && !!m.delivery));
    const pending = d.current().messages.find(m => m.text === 'Correction')!;
    assert.equal(pending.delivery?.label, 'Sending to Fixture host…');
    assert.equal(pending.delivery?.transient, true);
    assert.equal(pending.images?.[0]?.dataUrl, 'data:image/png;base64,aGVsbG8=');
    assert.equal(d.current().queue.length, 0);
    await d.workbench.refresh();
    assert.equal(d.current().messages.filter(m => m.text === 'Correction').length, 1, 'stale history cannot erase or duplicate pending steering');
    f.append(targetId, { type: 'delta', text: 'After' });
    await until(() => d.current().messages.some(m => m.text === 'After'));
    finish!(accepted); await outcome;
    assert.equal(d.current().messages.some(m => !!m.delivery), false);
    assert.equal(d.current().messages.filter(m => m.text === 'Correction').length, Number(accepted));
    if (!accepted) assert.ok(d.current().messages.some(m => m.text === 'BeforeAfter'), 'rejection rejoins the original reply');
    await d.workbench.refresh();
    assert.equal(d.current().messages.filter(m => m.text === 'Correction').length, Number(accepted));
  } finally { finish?.(false); await f.close(); }
});

test('plan updates use the selected workspace, require control and receive pushed revisions', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const workspaceId = d.current().id;
    const update = { mutationId: uuidv7(), revision: 1, upsert: [{ id: 'one', status: 'working' as const }] };
    await assert.rejects(d.workbench.call('updateWorktreePlan', { workspaceId, update }), /action was not sent/);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const original = d.client.request.bind(d.client);
    const plan = { revision: 2, title: 'Ship', retired: false, items: [{ id: 'one', text: 'Verify', status: 'working' as const }], updatedAt: new Date().toISOString(), updatedBy: 'agent' as const };
    d.client.request = async input => {
      if (input.kind === 'workspaces' && input.command.action === 'plan-update') {
        assert.equal(input.command.repoId, 'repo');
        assert.equal(input.command.workerId, undefined);
        assert.deepEqual(input.command.planUpdate, update);
        return { kind: 'workspaces', requestId: input.id, snapshot: { workers: [], plan } };
      }
      return original(input);
    };
    assert.deepEqual(await d.workbench.call('updateWorktreePlan', { workspaceId, update }), plan);
    f.workspaceUpdate({ workers: [], scope: { repoIds: ['repo'], revision: 20 }, planRevisions: [{ repoId: 'repo', revision: 2 }] });
    await until(() => d.current().planRevision === 2);
    f.workspaceUpdate({ workers: [], scope: { repoIds: ['repo'], revision: 21 }, planRevisions: [] });
    await until(() => d.current().planRevision === 0);
  } finally { await f.close(); }
});


test('restoring repositories settles on errors, disconnect and an empty listing without clearing cached rows early', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop();
    await until(() => !!d.current() && !d.workbench.snapshot.restoringWorkspaces);
    const active = d.workbench.snapshot.activeId;
    const originalScope = d.workbench.snapshot.desktopNavigation;
    assert.ok(originalScope);
    const request = d.client.request.bind(d.client);
    let delayed: { error: boolean; gate: Promise<void> } | undefined;
    d.client.request = async input => {
      if (input.kind !== 'repos' || !delayed) return request(input);
      const response = delayed;
      await response.gate;
      if (response.error) throw Error('Fixture listing failed.');
      return { kind: 'repos', requestId: input.id, repos: [] };
    };
    const holdList = async (error = false) => {
      f.daemonOffline(); await until(() => d.workbench.snapshot.workReady === false);
      let release!: () => void;
      delayed = { error, gate: new Promise<void>(resolve => { release = resolve; }) };
      f.daemonOnline(); await until(() => d.workbench.snapshot.restoringWorkspaces === true);
      assert.equal(d.workbench.snapshot.activeId, active);
      assert.equal(d.workbench.snapshot.desktopNavigation, undefined);
      return release;
    };
    (await holdList(true))();
    await until(() => !d.workbench.snapshot.restoringWorkspaces);
    assert.equal(d.workbench.snapshot.activeId, active);
    assert.equal(d.workbench.snapshot.desktopNavigation, undefined, 'a failed list must not publish cached navigation');

    const finishOldList = await holdList();
    f.daemonOffline();
    await until(() => d.workbench.snapshot.workReady === false);
    assert.equal(d.workbench.snapshot.restoringWorkspaces, false);
    finishOldList();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(d.workbench.snapshot.activeId, active);
    assert.equal(d.workbench.snapshot.desktopNavigation, undefined, 'a list from the lost connection must not enable publishing');

    (await holdList())();
    await until(() => !d.workbench.snapshot.restoringWorkspaces && d.workbench.snapshot.workspaces.length === 0);
    assert.equal(d.workbench.snapshot.activeId, undefined);
    await until(() => d.events.some(event => event.type === 'snapshot' && !event.snapshot.restoringWorkspaces &&
      event.snapshot.workspaces.length === 0 && !!event.snapshot.desktopNavigation &&
      event.snapshot.desktopNavigation.connection !== originalScope.connection));
  } finally { await f.close(); }
});

test('attachment reads prefer local bytes, fall back through the relay and reject a changed computer', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const attachment = { id: uuidv7(), name: 'file.txt', size: 3, mediaType: 'text/plain', sha256: 'a'.repeat(64), origin: 'upload' as const };
    const result = { attachment, offset: 0, base64: 'YWJj', eof: true };
    let mode = 'local', remote = 0, release: (() => void) | undefined;
    d.connection.readLocalAttachment = async (computer, command) => {
      assert.equal(computer, 'host-one'); assert.equal(command.requestId, f.initial);
      if (mode === 'relay') return;
      if (mode === 'delay') await new Promise<void>(resolve => { release = resolve; });
      return result;
    };
    const request = d.client.request.bind(d.client);
    d.client.request = async input => {
      if (input.kind === 'attachment-read') { remote++; return { kind: 'attachment-read', requestId: input.id, result }; }
      return request(input);
    };
    const input = { workspaceId: d.current().id, command: { requestId: f.initial, attachmentId: attachment.id, offset: 0, length: 3 } };
    assert.deepEqual(await d.workbench.call('readChatAttachment', input), result);
    assert.equal(remote, 0);
    mode = 'relay'; assert.deepEqual(await d.workbench.call('readChatAttachment', input), result);
    assert.equal(remote, 1);
    const beforeOffline = d.workbench.snapshot.attachmentReconnect ?? 0;
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    assert.equal(d.client.connected, true, 'the relay remains connected while the computer is offline');
    await assert.rejects(d.workbench.call('readChatAttachment', input), /connection to your computer was interrupted/);
    f.daemonOnline(); await until(() => d.workbench.snapshot.workReady === true);
    assert.equal(d.workbench.snapshot.attachmentReconnect, beforeOffline + 1);
    mode = 'delay'; const changed = assert.rejects(d.workbench.call('readChatAttachment', input), /connection changed/);
    await until(() => !!release); f.switchComputer(); await until(() => d.client.presence?.computer?.id === 'host-two');
    release!(); await changed; assert.equal(remote, 1);
  } finally { await f.close(); }
});

test('attachment cache identity survives a disconnected computer but never an account switch', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const scope = d.workbench.attachmentIdentity;
    assert.ok(scope);
    d.client.close();
    assert.equal(d.client.presence, null);
    assert.equal(d.workbench.attachmentIdentity, scope);
    d.setAccount('different-owner');
    assert.equal(d.workbench.attachmentIdentity, undefined);
  } finally { await f.close(); }
});

test('an archiving worktree is not polled and its refusals never become notices', async () => {
  const f = await fixture(true, false, 'canonical-phone-session', true);
  try {
    const d = f.desktop(); await until(() => !!d.current()?.messages.length);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const created = await d.workbench.call('newTask', { workspaceId: d.current().id }) as Snapshot;
    const worker = created.workspaces.find(workspace => workspace.id === created.activeId)!;
    await d.workbench.call('activate', { workspaceId: worker.id });
    // Let the loads that activation scheduled finish before the archive starts.
    await new Promise(resolve => setTimeout(resolve, 500));
    const request = d.client.request.bind(d.client);
    let release!: () => void, archiving = false, reads = 0;
    d.client.request = async input => {
      if (input.kind === 'workspaces' && input.command.action === 'archive') {
        archiving = true;
        await new Promise<void>(resolve => { release = resolve; });
        f.archiveRemotely(worker.workerId!);
        return request({ ...input, command: { action: 'list', repoId: 'repo' } });
      }
      if (archiving && input.kind === 'workspace-io' && input.command.workerId === worker.workerId) {
        reads++;
        throw new RoomRequestError('This worktree is not ready for editing. Restore it or finish its setup first.', WORKTREE_UNAVAILABLE_CODE);
      }
      return request(input);
    };
    const archive = d.workbench.call('archiveWorkspace', { workspaceId: worker.id });
    await until(() => archiving);
    assert.equal(d.workbench.snapshot.workspaces.find(item => item.id === worker.id)?.toolsAvailable, false);
    await new Promise(resolve => setTimeout(resolve, 5_600));
    release();
    await archive;
    assert.equal(reads, 0, 'no editor reads while the archive runs');
    assert.deepEqual(d.events.filter(event => event.type === 'hostError'), []);
  } finally { await f.close(); }
});

test('Fast mode cannot cross from Main into a worktree with the same model', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop();
    await until(() => d.current()?.model === 'opus');
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    f.supportFast(true);
    await d.workbench.call('providerModels', { workspaceId, provider: 'claude' });
    const fastMode = d.current().fastOption;
    if (!('fastMode' in CodeRequestSchema.shape)) return assert.equal(fastMode, undefined);
    assert.ok(fastMode);
    const { activeId } = await d.workbench.call('newTask', { workspaceId }) as Snapshot;
    await d.workbench.call('providerModels', { workspaceId: activeId, provider: 'claude' });
    const worker = d.workbench.snapshot.workspaces.find(ws => ws.id === activeId);
    assert.ok(worker?.fastOption);
    assert.notEqual(worker.fastOption.scope, fastMode.scope);
    await assert.rejects(d.workbench.call('send', { workspaceId: activeId, text: 'Follow up', fastMode }), /Fast mode changed/);
    assert.equal(f.requests.some(r => r.kind === 'code'), false);
  } finally { await f.close(); }
});

test('model lists name Main as the in-place checkout and a worktree by its worker', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const mainId = d.current().id;
    await d.workbench.call('providerModels', { workspaceId: mainId, provider: 'codex' });
    assert.deepEqual(f.requests.filter(r => r.kind === 'models').at(-1)?.context, { repoId: 'repo', mode: 'in-place' });
    const created = await d.workbench.call('newTask', { workspaceId: mainId }) as Snapshot;
    const worker = created.workspaces.find(workspace => workspace.id === created.activeId)!;
    await d.workbench.call('providerModels', { workspaceId: worker.id, provider: 'codex' });
    assert.deepEqual(f.requests.filter(r => r.kind === 'models').at(-1)?.context, { repoId: 'repo', mode: 'worktree', workerId: worker.workerId });
  } finally { await f.close(); }
});

test('cloning previews without control, clones only with control and opens the cloned Main', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    const request = d.client.request.bind(d.client);
    const sent: any[] = [];
    const plan = { url: 'https://github.com/acme/widgets.git', name: 'widgets', owner: 'acme', roots: ['/r/acme'], root: '/r/acme', destination: '/r/acme/widgets', repoId: 'repo' };
    d.client.request = async input => {
      if (input.kind !== 'clone-repository') return request(input);
      sent.push(input);
      return { kind: 'clone-repository', requestId: input.id, plan, ...(input.plan ? {} : { cloned: true }) } as any;
    };
    assert.deepEqual(await d.workbench.call('cloneRepository', { source: 'acme/widgets', plan: true }), { plan });
    await assert.rejects(d.workbench.call('cloneRepository', { source: 'acme/widgets', root: '/r/acme' }), /not been sent|Use here|action was not sent|blocked/i);
    assert.equal(sent.length, 1, 'cloning without control never reaches the computer');
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const cloned = await d.workbench.call('cloneRepository', { source: 'acme/widgets', root: '/r/acme' }) as any;
    assert.equal(cloned.cloned, true);
    assert.equal(cloned.workspaceId, d.workbench.snapshot.workspaces.find(w => w.repoId === 'repo' && !w.isolated)!.id);
    assert.deepEqual(sent.map(r => ({ plan: r.plan, root: r.root })), [{ plan: true, root: undefined }, { plan: undefined, root: '/r/acme' }]);
  } finally { await f.close(); }
});

for (const delivered of [true, false]) test(`a correction whose reply is lost ${delivered ? 'is confirmed from history without a notice' : 'is reported once after history never shows it'}`, async () => {
  const f = await fixture();
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const workspaceId = d.current().id;
    await d.workbench.call('send', { workspaceId, text: 'Current work' });
    const targetId = String(f.requests.find(r => r.kind === 'code')!.id);
    f.append(targetId, { type: 'delta', text: 'Working' });
    await until(() => d.current().messages.some(m => m.text === 'Working'));
    const request = d.client.request.bind(d.client);
    d.client.request = async input => {
      if (input.kind !== 'steer') return request(input);
      if (delivered) f.runs.get(targetId)!.steering = [{ id: input.id, prompt: input.prompt, afterSeq: 1 }];
      throw new RoomRequestTimeoutError(input);
    };
    await d.workbench.call('steer', { workspaceId, text: 'Correction' });
    assert.match(d.current().messages.find(m => m.text === 'Correction')?.delivery?.label ?? '', /Checking that .* received this/);
    await until(() => !d.current().messages.some(m => !!m.delivery));
    assert.equal(d.current().messages.filter(m => m.text === 'Correction').length, Number(delivered));
    const errors = d.events.filter(event => event.type === 'hostError');
    assert.deepEqual(errors.map((event: any) => [event.settled, /didn’t confirm your correction/.test(event.message)]), delivered ? [] : [[true, true]]);
    assert.ok(!errors.some((event: any) => /has not confirmed steer/.test(event.message)));
  } finally { await f.close(); }
});

for (const landed of [true, false]) test(`a worktree whose creation reply is lost ${landed ? 'opens once the computer shows it' : 'is reported once if it never appears'}`, async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const request = d.client.request.bind(d.client);
    d.client.request = async input => {
      if (input.kind === 'workspaces' && input.command.action === 'create') {
        if (landed) await request(input);
        throw new RoomRequestTimeoutError(input);
      }
      return request(input);
    };
    const created = d.workbench.call('newTask', { workspaceId: d.current().id });
    if (!landed) { await assert.rejects(created, /worktree wasn’t created/); return; }
    const snapshot = await created as Snapshot;
    assert.ok(snapshot.workspaces.find(workspace => workspace.id === snapshot.activeId)?.isolated, 'the new worktree is open');
    assert.ok(!d.events.some(event => event.type === 'hostError'));
  } finally { await f.close(); }
});

test('a rename whose reply is lost settles once the new name shows up', async () => {
  const f = await fixture(true);
  try {
    const d = f.desktop(); await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    const created = await d.workbench.call('newTask', { workspaceId: d.current().id }) as Snapshot;
    const request = d.client.request.bind(d.client);
    d.client.request = async input => {
      if (input.kind === 'workspaces' && input.command.action === 'rename') { await request(input); throw new RoomRequestTimeoutError(input); }
      return request(input);
    };
    await d.workbench.call('renameWorkspace', { workspaceId: created.activeId, title: 'Better name' });
    assert.equal(d.workbench.snapshot.workspaces.find(workspace => workspace.id === created.activeId)?.name, 'Better name');
  } finally { await f.close(); }
});

test('subscription usage keeps readings and pending replies within the paired identity and provider sign-in', async () => {
  const f = await fixture(true);
  try {
    const requests: { provider: AiUsage['provider']; finish: (reading: AiUsage) => void }[] = [];
    f.onUsageCheck((provider, finish) => requests.push({ provider, finish }));
    const d = f.desktop();
    const usage = () => d.workbench.snapshot.usage!;
    await until(() => usage().sections.length === 2);
    assert.equal(d.client.presence?.readOnly, true);
    assert.equal(requests.length, 0);
    const read = (refresh = false) => d.workbench.call('readUsage', { scope: usage().scope, refresh });
    const reply = (index: number, provider = requests[index].provider) => {
      requests[index].finish({ provider, status: 'available', sampledAt: new Date().toISOString(), windows: [] });
    };

    const first = read();
    await until(() => requests.length === 2);
    await read(true);
    assert.equal(requests.length, 2, 'concurrent requests share each provider read');
    reply(0);
    reply(1, 'fast-ai');
    await first;
    assert.equal(usage().sections.find(s => s.provider === 'claude')?.data?.provider, 'claude');
    assert.equal(usage().sections.find(s => s.provider === 'codex')?.notice, 'Couldn’t check usage');

    const refresh = read(true);
    await until(() => requests.length === 4);
    const previousScope = usage().scope;
    d.setAccount('different-account');
    reply(2);
    reply(3);
    await refresh;
    assert.notEqual(usage().scope, previousScope);
    assert.ok(usage().sections.every(s => !s.data));
    await d.workbench.call('readUsage', { scope: previousScope, refresh: true });
    assert.equal(requests.length, 4, 'an outdated renderer cannot start a read');

    const current = read();
    await until(() => requests.length === 6);
    f.setProviderHealth('claude', { auth: 'login_required', allowance: 'unknown' });
    await until(() => usage().sections.length === 1);
    reply(4);
    reply(5);
    await current;
    assert.deepEqual(usage().sections.map(s => s.data?.provider), ['codex']);
    f.setProviderHealth('claude', { auth: 'authenticated', allowance: 'unknown' });
    await until(() => usage().sections.length === 2);
    assert.equal(usage().sections.find(s => s.provider === 'claude')?.data, undefined);

    f.switchComputer();
    await until(() => d.client.presence?.computer?.id === 'host-two');
    assert.ok(usage().sections.every(s => !s.data));
  } finally { await f.close(); }
});

test('account usage binds to the open checkout and rejects late replies after changing identity', async () => {
  const f = await fixture(true);
  try {
    const reads: { query: unknown; finish: (result: unknown) => void }[] = [];
    f.onAccountUsage((query, finish) => reads.push({ query, finish }));
    const d = f.desktop();
    const scope = () => d.workbench.snapshot.usage?.accountScope;
    await until(() => !!scope());
    const current = scope();
    const inspect = { provider: 'codex', id: 'current' };
    const read = () => d.workbench.call('readAccountUsage', { scope: current, inspect });
    const result = { active: { ...inspect, label: 'Work', isDefault: false }, others: [], required: true,
      reading: { ...inspect, state: 'signed-out' } };
    const first = read();
    await until(() => reads.length === 1);
    assert.deepEqual(reads[0].query, { repoId: 'repo', provider: 'claude', inspect });
    reads[0].finish(result);
    assert.deepEqual(await first, result);
    const late = assert.rejects(read());
    await until(() => reads.length === 2);
    d.setAccount('other');
    reads[1].finish(result);
    await late;
    await assert.rejects(read());
    assert.equal(reads.length, 2);
  } finally { await f.close(); }
});

test('the open chat reads its history again when an automation posts a result', async () => {
  const f = await fixture();
  try {
    const d = f.desktop();
    await until(() => !!d.current() && !d.current().historyLoading);
    d.client.takeControl(); await until(() => !!d.current().canSend);
    await until(() => !(d.workbench as any).listing && !(d.workbench as any).entries.get(d.current().id).loading);
    const historyCount = () => f.requests.filter(r => r.kind === 'workspaces' && (r.command as any).action === 'history').length;
    const post = (runId: string) => f.workspaceUpdate({ workers: f.workers, scope: { repoIds: ['repo', 'unused'], revision: 0 },
      automationPosts: [{ repoId: d.current().repoId!, workerId: d.current().workerId, runId }] });
    const runId = uuidv7(), before = historyCount();
    post(runId);
    await until(() => historyCount() > before);
    await until(() => !(d.workbench as any).entries.get(d.current().id).loading);
    const after = historyCount();
    post(runId);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(historyCount(), after, 'the same post is not read twice');
  } finally { await f.close(); }
});

/** A hundred and more conversations, one of them on screen, and control of the computer. */
async function busySidebar(locked: boolean) {
  const f = await fixture(true, false, undefined, false, true);
  const now = new Date().toISOString();
  for (let i = 0; i < 120; i++) f.workers.push({ repoId: 'repo', workerId: uuidv7(), workspaceId: uuidv7(), conversationId: uuidv7(),
    title: `Worker ${i}`, state: 'ready', brief: '', createdAt: now, updatedAt: now });
  f.onAccountRoutes(finish => finish(locked ? false : 'unlocked'));
  const d = f.desktop();
  await until(() => !!d.current()?.messages.length && !d.current().exclusiveAccount, 1000);
  f.automaticControl(); await until(() => !!d.current().canSend, 1000);
  const reads = () => f.requests.filter(request => request.kind === 'provider-accounts')
    .map(request => (request.command as { workspaces?: unknown[] }).workspaces ?? []);
  const sent = () => f.requests.filter(request => request.kind === 'code');
  return { f, d, reads, sent };
}

for (const locked of [true, false]) test(`a waiting message goes out soon after repeated drops lose account reads, locked=${locked}`, async () => {
  const { f, d, reads, sent } = await busySidebar(locked);
  try {
    let answering = false;
    f.onAccountRoutes(finish => { if (answering) finish(locked ? false : 'unlocked'); });
    for (let drop = 0; drop < 3; drop++) {
      f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
      const before = reads().length;
      f.daemonOnline(); await until(() => reads().length >= before + 2);
    }
    const before = reads().length;
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'This is a test message.' });
    await until(() => d.current().queue.concat().some(prompt => prompt.delivery?.label === 'Sending to Fixture host…') ||
      d.current().messages.some(message => message.delivery?.label === 'Sending to Fixture host…'));
    assert.equal(sent().length, 0, 'nothing leaves before this connection has answered');
    // The connection starts working again without the computer saying anything new.
    answering = true;
    const recovered = performance.now();
    await until(() => sent().length === 1, 250);
    assert.ok(performance.now() - recovered < 2000);
    // Only the conversation with the message was asked about, not the other 120.
    for (const scopes of reads().slice(before)) if (scopes.length !== 32) assert.equal(scopes.length, 1);
  } finally { await f.close(); }
});

test('a waiting conversation is sent without the rest of a locked sidebar', async () => {
  const { f, d, reads, sent } = await busySidebar(true);
  try {
    // Every batch of the full read is lost. Only the single conversation gets an answer.
    let asked = 0;
    f.onAccountRoutes(finish => {
      asked = (reads().at(-1) as unknown[]).length;
      if (asked === 1) finish(false);
    });
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Waiting while away' });
    f.daemonOnline();
    await until(() => sent().length === 1);
    assert.ok(d.workbench.snapshot.workspaces.some(row => row.exclusiveAccount?.state === 'checking'));
  } finally { await f.close(); }
});

test('a rule added while away keeps a waiting message off the wrong account', async () => {
  const { f, d, sent } = await busySidebar(false);
  try {
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Written before the rule' });
    f.onAccountRoutes(finish => finish(true));
    f.daemonOnline();
    await until(() => d.current().queue.some(prompt => !!prompt.delivery?.retryable) ||
      d.current().messages.some(message => !!message.delivery?.retryable));
    assert.equal(d.current().exclusiveAccount?.state, 'conflict');
    assert.equal(sent().length, 0);
  } finally { await f.close(); }
});

test('a lost receipt lookup after a drop is asked again', async () => {
  const f = await fixture(true, false, undefined, false, true);
  try {
    const d = f.desktop();
    await until(() => !!d.current()?.messages.length);
    f.automaticControl(); await until(() => !!d.current().canSend);
    f.holdAcceptance();
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Sent as the connection failed' });
    const sent = () => f.requests.filter(request => request.kind === 'code');
    await until(() => sent().length === 1);
    let lookups = 0;
    f.onDeliveryCheck(finish => { if (++lookups > 1) finish('missing'); });
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    f.resumeAcceptance();
    const recovered = performance.now();
    f.daemonOnline();
    await until(() => sent().length === 2, 400);
    assert.ok(performance.now() - recovered < 3000);
  } finally { await f.close(); }
});

test('a computer that keeps refusing account reads is asked less and less often', async () => {
  const f = await fixture(true, false, undefined, false, true);
  try {
    const d = f.desktop('owner', undefined, undefined, undefined, undefined, undefined, 20);
    await until(() => !!d.current()?.messages.length);
    f.automaticControl(); await until(() => !!d.current().canSend);
    let single = 0;
    const small = () => (f.requests.filter(request => request.kind === 'provider-accounts').at(-1)!.command as { workspaces?: unknown[] }).workspaces?.length === 1;
    f.onAccountRoutes((_finish, fail) => { if (small()) single++; fail(); });
    f.daemonOffline(); await until(() => !d.workbench.snapshot.workReady);
    await d.workbench.call('send', { workspaceId: d.current().id, text: 'Waiting on a refusal' });
    f.daemonOnline();
    await until(() => single >= 2);
    await new Promise(resolve => setTimeout(resolve, 600));
    // At a fixed 20 ms this would be about 30 reads.
    assert.ok(single <= 8, `asked ${single} times`);
    assert.equal(f.requests.filter(request => request.kind === 'code').length, 0);
    f.onAccountRoutes(finish => finish());
    await until(() => f.requests.some(request => request.kind === 'code'), 600);
  } finally { await f.close(); }
});
