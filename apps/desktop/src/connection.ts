import { PeerAttachments } from './peerAttachments.js';
import { ChatEventSchema } from './chatService.js';
import { AccountDevicesClient, DeviceRemovedError } from './accountDevices.js';
import { join } from 'node:path';
import type { DeviceList } from '@lucidity/shared';
import { loadOrCreateDeviceProof } from '@lucidity/shared/device-proof-file';
import { WebSocket } from 'ws';
import { uuidv7 } from 'uuidv7';
import { RoomClient, type RoomClientEvent } from '@lucidity/shared/room-client';
import { DesktopUpdates, desktopCompatibility } from './updates.js';
import { DesktopAuth, type CredentialEncryption } from './auth.js';
import type { ConnectionView, HostEvent, Requests } from './protocol.js';
import type { WorkspaceIOCommand, DoctorRequest } from '@lucidity/shared';
import { LocalWorkspaceReader } from './localWorkspace.js';
import { LocalAttachments } from './localAttachments.js';
import type { FileUploadCommand, AttachmentReadCommand } from '@lucidity/shared';
import { loadDeviceProfile, saveDeviceProfile } from './deviceProfile.js';
import { DesktopHostReadEnrollment, type HostReadRegistration } from './hostReadEnrollment.js';
import { HostReadCredentialFile } from './hostReadCredential.js';
import { SupervisedHostReads } from './supervisedHostReads.js';
import { DesktopHostWrites, KeptHostWrites } from './hostWrites.js';
import { desktopPairedLan, pairedLanReadsAfter, type DesktopPairedLan } from './pairedLanDesktop.js';
import { pairedLanHelper } from './pairedLanHelper.js';
import { selectOfflineConversation, type OfflineStartup } from './offlineDiscovery.js';
import { CodeReadRoutes, ControlDeviceProfileSchema, DEVICE_INSTALLATION_PROOF_HEADER, type ControlDeviceProfile,
  type CodeReadRequest } from '@lucidity/shared';

interface Options {
  directory: string;
  apiUrl: string;
  webUrl: string;
  name: string;
  release?: string;
  hostReadDirectory?: string;
  hostWriteDirectory?: string;
  keepHostWrites?: boolean;
  /** The Wi-Fi key helper. Absent, nothing enrolls, reads over the network or starts it. */
  pairedLanHelper?: string;
  pairedLanWrites?: boolean;
  encryption: CredentialEncryption;
  openBrowser(url: string): Promise<void>;
  approved?(): void;
  emit(event: HostEvent): void;
}

/** Electron main owns credentials and the authenticated transport. No Node or
 * raw socket is exposed across preload, and no local host is started here. */
export class DesktopConnection {
  readonly codeReadRoutes = new CodeReadRoutes();
  private readonly local = new LocalWorkspaceReader();
  private readonly attachments = new LocalAttachments({
    identity: () => this.localAttachmentIdentity(),
    available: (route) => {
      const view = this.view;
      return view.connected && !!view.presence?.daemonConnected && view.workReady !== false &&
        (route !== 'upload' || view.presence.readOnly === false);
    },
    mint: async () => {
      if (!this.client) throw Error('Reconnect to your computer.');
      const response = await this.client.request({ id: uuidv7(), kind: 'attachment-session' });
      if (response.kind !== 'attachment-session') throw Error('Unexpected local attachment session.');
      return response;
    },
  });
  readonly auth: DesktopAuth;
  readonly devices: AccountDevicesClient;
  readonly hostReads?: Pick<SupervisedHostReads, 'read'>;
  readonly pairedLan?: DesktopPairedLan;
  private readonly hostEnrollment?: DesktopHostReadEnrollment;
  private hostRegistration?: HostReadRegistration;
  readonly hostWrites?: DesktopHostWrites;
  private signingOut = false;
  private deviceList?: DeviceList;
  private installationProof?: string;
  private deviceTimer?: ReturnType<typeof setTimeout>;
  private refreshingDevices = false;
  private closed = false;
  client?: RoomClient;
  private credential?: string;
  private updates?: DesktopUpdates;
  private message?: string;
  private memoryComputerId?: string;
  private localComputerId?: string;
  private profile: ControlDeviceProfile = { name: 'Desktop', kind: 'desktop' };
  private foreground = true;
  activity(state: import('@lucidity/shared').DeviceActivity): void {
    if (state !== 'input') this.foreground = state === 'foreground';
    this.client?.activity(state);
  }
  private readonly listeners = new Set<(event: RoomClientEvent) => void>();
  constructor(private readonly options: Options) {
    this.devices = new AccountDevicesClient(options.apiUrl, () => this.auth.credential);
    this.auth = new DesktopAuth({ ...options, changed: () => this.synchronize() });
    const { release, hostReadDirectory: directory, hostWriteDirectory, pairedLanHelper: helper } = options;
    const view = () => {
      const view = this.view;
      return { ...view, signInRequired: view.signInRequired || this.updates?.signInRequired || this.signingOut };
    };
    const credential = () => this.closed ? undefined : this.auth.credential;
    const kept = new KeptHostWrites(options.directory, options.encryption);
    if (release && hostWriteDirectory) {
      this.hostWrites = new DesktopHostWrites({ apiUrl: options.apiUrl, release, directory: hostWriteDirectory,
        current: () => ({
          view: { ...this.view, signInRequired: this.view.signInRequired || this.updates?.signInRequired || this.signingOut },
          credential: this.closed ? undefined : this.auth.credential,
        }),
        localLink: () => this.local.deviceRosterLink(true), kept: options.keepHostWrites ? kept : undefined });
    }
    // With keeping off, anything an earlier start saved goes.
    if (!this.hostWrites?.keeps) void kept.clear().catch(() => {});
    if (release && directory) {
      const store = new HostReadCredentialFile(options.directory, options.encryption);
      this.hostEnrollment = new DesktopHostReadEnrollment({ apiUrl: options.apiUrl, directory, release, store,
        current: () => ({ view: view(), credential: credential() }), localLink: () => this.local.deviceRosterLink(true) });
      this.hostReads = new SupervisedHostReads({ directory, store, release, routes: this.codeReadRoutes,
        view, credential, route: (read, signal) => this.readCode(read, signal), lifecycle: () => this.hostEnrollment!.signal });
    }
    if (release && helper) {
      this.pairedLan = desktopPairedLan({ apiUrl: options.apiUrl, release, directory: options.directory,
        encryption: options.encryption, helper: pairedLanHelper(helper), view, credential,
        installationProof: () => this.installationProof, writes: options.pairedLanWrites });
      this.hostReads = pairedLanReadsAfter(this.hostReads, this.pairedLan);
    }
  }
  get view(): ConnectionView {
    const auth = this.auth.view;
    const presence = this.client?.presence;
    const compatibility = desktopCompatibility(presence?.runtime?.managedUpdates === 1, this.options.release,
      presence?.computer?.id, presence?.runtime?.protocol, this.updates?.state ?? null);
    const refused = this.message === 'Sign in to reconnect.' || this.message === 'Connection refused. Reconnect to try again.';
    const registering = presence?.daemonConnected && !presence.runtime;
    const computerId = presence?.computer === null ? undefined : presence?.computer?.id ?? this.localComputerId;
    const directReadEvidence = auth.status === 'signed-in' && auth.account && computerId && !refused &&
      !this.updates?.signInRequired ? this.codeReadRoutes.directEvidence({
        accountId: auth.account.id, computerId, deviceId: this.auth.deviceId, protocol: presence?.runtime?.protocol,
      }) : undefined;
    return { workReady: !registering && compatibility.ready, compatibility: compatibility.phase,
      signInRequired: refused || (compatibility.phase === 'checking' && this.updates?.signInRequired),
      auth: auth.status, account: auth.account, approvalCode: auth.code,
      connected: this.client?.connected ?? false, presence: this.client?.presence ?? null,
      message: auth.error ?? compatibility.message ?? this.message,
      newDevices: this.deviceList?.devices.filter(device => this.deviceList?.newDevices.includes(device.id)),
      localComputerId: this.localComputerId, directReadEvidence, device: { id: this.auth.deviceId, ...this.profile } };
  }
  async connectionHealth(input: Requests['connectionHealth']['input']): Promise<Requests['connectionHealth']['output']> {
    if (!input?.accountId || !input.computerId) return null;
    const client = this.client;
    const current = () => {
      const view = this.view;
      return !!client && client === this.client && view.auth === 'signed-in' && !view.signInRequired &&
        view.account?.id === input.accountId && view.connected && view.presence?.daemonConnected &&
        view.presence.computer?.id === input.computerId;
    };
    if (!client || !current()) return null;
    const reply = await client.request({ id: uuidv7(), kind: 'getConfig',
      connectionHealth: { computerId: input.computerId, history: input.history === true } }, AbortSignal.timeout(5000));
    return current() && reply.kind === 'config' && reply.connectionHealth?.computerId === input.computerId
      ? reply.connectionHealth : null;
  }
  async start(): Promise<void> {
    if (this.closed) return;
    this.installationProof = loadOrCreateDeviceProof(join(this.options.directory, 'desktop-installation-proof'));
    const profile = await loadDeviceProfile(this.options.directory);
    if (this.closed) return;
    const localComputerId = await this.local.computerId();
    if (this.closed) return;
    this.profile = profile;
    this.localComputerId = localComputerId;
    try {
      await this.auth.load();
      if (!this.closed) void this.auth.refreshAccount();
    }
    catch { this.publish(); }
  }
  async signIn(): Promise<ConnectionView> { await this.auth.begin(); return this.view; }
  async refreshLocalComputer(): Promise<void> {
    const client = this.client;
    const id = await this.local.computerId(true);
    if (client !== this.client || id === this.localComputerId) return;
    this.localComputerId = id;
    client?.identifyDevice({ ...this.profile, localComputerId: id });
    this.publish();
  }
  async signOut(): Promise<ConnectionView> {
    this.signingOut = true;
    this.hostRegistration = undefined;
    const cleared = this.hostEnrollment?.invalidate();
    await this.hostWrites?.invalidate();
    this.pairedLan?.withdraw();
    this.codeReadRoutes.bind();
    this.client?.close(); this.updates?.close();
    try {
      if (cleared) await cleared;
      await this.auth.signOut();
    } finally { this.signingOut = false; }
    return this.view;
  }
  takeControl(): ConnectionView {
    if (!this.client) throw new Error('Sign in before taking control.');
    this.client.takeControl();
    return this.view;
  }
  async renameDevice(name: string): Promise<ConnectionView> {
    const profile = ControlDeviceProfileSchema.parse({ ...this.profile, name });
    const list = await this.listDevices();
    const current = list.devices.find(device => device.current);
    if (!current) throw new Error('Reconnect before renaming this device.');
    await this.devices.rename(current.id, profile.name);
    await saveDeviceProfile(this.options.directory, profile);
    this.profile = profile;
    this.client?.renameDevice(profile.name);
    this.publish();
    return this.view;
  }
  async listDevices(): Promise<DeviceList> {
    if (this.closed) throw new Error('Desktop connection is closed.');
    const credential = this.auth.credential;
    const client = this.client, deviceId = this.auth.deviceId;
    const link = await this.local.deviceRosterLink();
    if (this.closed) throw new Error('Desktop connection is closed.');
    if (credential !== this.auth.credential) throw new Error('Your account changed. Reopen Devices.');
    try {
      await this.devices.register({ ...this.profile, installationId: this.auth.deviceId, appVersion: this.options.release,
        localComputerId: link?.id }, this.installationProof, link?.proof);
    }
    catch (error) {
      if (!this.closed && credential && error instanceof DeviceRemovedError) await this.auth.forgetRevoked(credential);
      throw error;
    }
    if (this.closed) throw new Error('Desktop connection is closed.');
    if (credential !== this.auth.credential) throw new Error('Your account changed. Reopen Devices.');
    if ((this.hostEnrollment || this.hostWrites) && credential && !this.signingOut && client === this.client && deviceId === this.auth.deviceId &&
        link && this.installationProof)
      this.hostRegistration = { credential, deviceId, link, installationProof: this.installationProof };
    const list = await this.devices.list();
    if (this.closed) throw new Error('Desktop connection is closed.');
    if (credential !== this.auth.credential) throw new Error('Your account changed. Reopen Devices.');
    this.deviceList = list;
    const current = list.devices.find(device => device.current);
    if (current) this.profile = { name: current.name, kind: current.kind };
    this.publish();
    return list;
  }
  private async refreshDevices(): Promise<void> {
    if (this.closed || this.refreshingDevices) return;
    this.refreshingDevices = true;
    try { await this.listDevices(); } catch { /* Settings exposes failures; background retries retain the last list. */ }
    finally {
      this.refreshingDevices = false;
      clearTimeout(this.deviceTimer);
      if (!this.closed && this.auth.credential) this.deviceTimer = setTimeout(() => void this.refreshDevices(), 300_000);
    }
  }
  subscribe(listener: (event: RoomClientEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  ensureCapability(request: DoctorRequest): void {
    if (!this.updates) throw new Error('Your computer’s Lucidity service is missing support for this command. Update or restart the service, then try again. Your command is saved.');
    if (!this.view.presence?.runtime?.managedUpdates && !this.updates.state?.connected)
      throw new Error('Install the managed Lucidity updater on your computer to continue. Your command is saved.');
    this.updates.ensure(request);
  }
  doctorProgress(id: string) { return this.updates?.state?.doctor?.find(entry => entry.id === id); }
  async readLocal(computerId: string, command: WorkspaceIOCommand) {
    const view = this.view;
    if (view.auth !== 'signed-in' || !view.connected || !view.presence?.daemonConnected
      || view.workReady === false || view.presence.computer?.id !== computerId) return;
    return this.local.read(computerId, command);
  }
  private peer?: PeerAttachments;
  private attachmentComputer?: { credential: string; id: string };
  private localAttachmentIdentity(): string | undefined {
    const credential = this.auth.credential;
    if (this.closed || !credential) return;
    const computer = this.client?.presence?.computer;
    if (computer) this.attachmentComputer = { credential, id: computer.id };
    if (this.attachmentComputer?.credential !== credential) return;
    return JSON.stringify([this.options.apiUrl, credential, this.attachmentComputer.id]);
  }
  async uploadLocalAttachment(computerId: string, command: FileUploadCommand) {
    if (this.view.presence?.readOnly !== false || this.view.presence.computer?.id !== computerId) return;
    return this.attachments.upload(computerId, command);
  }
  async readLocalAttachment(computerId: string, command: AttachmentReadCommand) {
    if (this.view.presence?.computer?.id !== computerId) return;
    const client = this.client;
    const local = await this.attachments.read(computerId, command);
    if (local || this.localComputerId === computerId || client !== this.client) return local;
    const presence = client?.presence;
    if (!client?.connected || !presence?.daemonConnected || presence.computer?.id !== computerId ||
        !presence.runtime?.features.includes('attachment-peer') || this.view.workReady === false) return;
    if (this.peer?.computerId !== computerId) {
      this.peer?.close();
      this.peer = new PeerAttachments(client, computerId);
    }
    return this.peer.read(command);
  }
  async localAttachmentSource(computerId: string, command: Pick<AttachmentReadCommand, 'requestId' | 'attachmentId'>) {
    if (this.view.presence?.computer?.id !== computerId || this.localComputerId !== computerId) return;
    return this.attachments.source(computerId, command);
  }
  resume(): void { if (!this.closed) this.client?.resume(); }

  /** Same-computer startup with no saved repository, Worker or revision. Exists only behind the host read gate. */
  selectOfflineConversation(preferred?: { repoId: string; workerId?: string },
    signal: AbortSignal = AbortSignal.timeout(10_000)): Promise<OfflineStartup> {
    const reads = this.hostReads, enrollment = this.hostEnrollment;
    if (!reads || !enrollment || this.closed) return Promise.resolve({ status: 'unavailable' });
    // Each read checks its own enrollment and sign-in. Selection spans several reads, so it keeps
    // the ones it started with: a sign-out, a replaced sign-in or a new enrollment ends all of it.
    const subject = () => JSON.stringify([this.auth.credential, this.view.account?.id, this.view.device?.id]);
    const started = subject();
    const ended = new AbortController();
    const current = () => {
      if (this.closed || subject() !== started) ended.abort();
      return !ended.signal.aborted;
    };
    const scoped = AbortSignal.any([signal, enrollment.signal, ended.signal]);
    return selectOfflineConversation({
      read: async (request, abort) => {
        if (!current()) return { status: 'denied' };
        const result = await reads.read(request, abort);
        return current() ? result : { status: 'denied' };
      },
    }, { preferred, signal: scoped });
  }

  readCode(request: CodeReadRequest, signal?: AbortSignal) {
    if (this.closed || this.auth.view.status !== 'signed-in')
      return Promise.resolve({ state: 'denied', reason: 'Sign in to read from your computer.' } as const);
    return this.codeReadRoutes.read(request, {
      pair: () => {
        const presence = this.client?.presence;
        if (this.client?.connected && presence?.daemonConnected)
          return { computerId: presence.computer?.id, protocol: presence.runtime?.protocol };
      },
      read: async read => {
        const client = this.client;
        if (!client) return { state: 'unavailable' };
        if (!this.view.workReady) return { state: 'denied', reason: 'The paired computer is not ready to serve this read.' };
        return { state: 'ready', value: await client.request(read, signal) };
      },
    }, signal);
  }

  close(): Promise<void> | undefined {
    this.closed = true;
    this.hostEnrollment?.close();
    const saved = this.hostWrites?.close();
    this.pairedLan?.close();
    this.codeReadRoutes.bind();
    this.peer?.close();
    clearTimeout(this.deviceTimer);
    this.auth.close();
    this.client?.close();
    this.updates?.close();
    return saved;
  }

  private synchronize(): void {
    if (this.closed) return;
    const credential = this.auth.credential;
    if (credential !== this.credential) {
      this.hostRegistration = undefined;
      this.codeReadRoutes.bind();
      this.peer?.close(); this.peer = undefined;
      this.attachmentComputer = undefined;
      this.client?.close(); this.updates?.close(); this.updates = undefined;
      this.client = undefined;
      this.credential = credential;
      this.message = undefined;
      this.deviceList = undefined; clearTimeout(this.deviceTimer);
      if (credential) {
        if (this.options.release) {
          this.updates = new DesktopUpdates({ apiUrl: this.options.apiUrl, credential, deviceId: this.auth.deviceId,
            releaseId: this.options.release, changed: () => this.publish() });
          this.updates.start();
        }
        const client = new RoomClient({ url: new URL('/api/room', this.options.apiUrl).toString(),
          deviceId: this.auth.deviceId, automaticControl: true, release: this.options.release, requestId: uuidv7,
          deviceProfile: { ...this.profile, localComputerId: this.localComputerId },
          socket: (url) => new WebSocket(url, { headers: { Authorization: `Bearer ${credential}`,
            ...(this.installationProof ? { [DEVICE_INSTALLATION_PROOF_HEADER]: this.installationProof } : {}) } }),
        });
        this.client = client;
        client.activity(this.foreground ? 'foreground' : 'background');
        client.subscribe((event) => {
          if (this.closed || this.client !== client) return;
          if (this.peer && (!client.connected || !client.presence?.daemonConnected ||
              client.presence.computer?.id !== this.peer.computerId)) {
            this.peer.close();
            this.peer = undefined;
          }
          if (event.type === 'connection') {
            if (event.reason === 'Sign in to reconnect.' || event.reason === 'Connection refused. Reconnect to try again.')
              this.codeReadRoutes.bind();
            this.codeReadRoutes.observePair(event.presence?.computer?.id, event.presence?.runtime?.protocol);
            this.localAttachmentIdentity();
            this.message = event.reason; this.publish();
            void this.local.computerId().then(id => {
              if (this.closed || this.client !== client || id === this.localComputerId) return;
              this.localComputerId = id;
              client.identifyDevice({ ...this.profile, localComputerId: id });
              this.publish();
            });
          }
          if (event.type === 'frame' && this.view.account?.id) {
            const chat = ChatEventSchema.safeParse(event.frame);
            if (chat.success) this.options.emit({ type: 'chat', accountId: this.view.account.id, event: chat.data });
            const { kind, computerId, checking } = event.frame;
            const presence = client.presence;
            if (kind === 'memory-activity' && typeof checking === 'boolean' && typeof computerId === 'string'
              && presence?.daemonConnected && presence.computer?.id === computerId) {
              this.memoryComputerId = checking ? computerId : undefined;
              this.options.emit({ type: 'memoryActivity', checking });
            }
          }
          for (const listener of this.listeners) listener(event);
        });
        client.start();
        void this.refreshDevices();
      }
    }
    this.publish();
  }
  private publish(): void {
    if (this.closed) return;
    void this.hostEnrollment?.update(this.hostRegistration);
    void this.hostWrites?.update(this.hostRegistration);
    const connection = this.view;
    this.pairedLan?.observeControl(connection);
    if (this.memoryComputerId && (connection.auth !== 'signed-in' || !connection.presence?.daemonConnected
      || connection.presence.computer?.id !== this.memoryComputerId)) {
      this.memoryComputerId = undefined;
      this.options.emit({ type: 'memoryActivity', checking: false });
    }
    this.options.emit({ type: 'connection', connection });
  }
}
