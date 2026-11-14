import { WebSocket } from 'ws';
import { uuidv7 } from 'uuidv7';
import { RoomClient, type RoomClientEvent } from '@lucidity/shared/room-client';
import { DesktopUpdates, desktopCompatibility } from './updates.js';
import { DesktopAuth, type CredentialEncryption } from './auth.js';
import type { ConnectionView, HostEvent } from './protocol.js';
import type { WorkspaceIOCommand, DoctorRequest } from '@lucidity/shared';
import { LocalWorkspaceReader } from './localWorkspace.js';
import { loadDeviceProfile, saveDeviceProfile } from './deviceProfile.js';
import { ControlDeviceProfileSchema, type ControlDeviceProfile } from '@lucidity/shared';

interface Options {
  directory: string;
  apiUrl: string;
  webUrl: string;
  name: string;
  release?: string;
  encryption: CredentialEncryption;
  openBrowser(url: string): Promise<void>;
  emit(event: HostEvent): void;
}

/** Electron main owns credentials and the authenticated transport. No Node or
 * raw socket is exposed across preload, and no local host is started here. */
export class DesktopConnection {
  private readonly local = new LocalWorkspaceReader();
  readonly auth: DesktopAuth;
  client?: RoomClient;
  private credential?: string;
  private updates?: DesktopUpdates;
  private message?: string;
  private localComputerId?: string;
  private profile: ControlDeviceProfile = { name: 'Desktop', kind: 'desktop' };
  private readonly listeners = new Set<(event: RoomClientEvent) => void>();
  constructor(private readonly options: Options) {
    this.auth = new DesktopAuth({ ...options, changed: () => this.synchronize() });
  }
  get view(): ConnectionView {
    const auth = this.auth.view;
    const presence = this.client?.presence;
    const compatibility = desktopCompatibility(presence?.runtime?.managedUpdates === 1, this.options.release,
      presence?.computer?.id, presence?.runtime?.protocol, this.updates?.state ?? null);
    return { workReady: compatibility.ready, auth: auth.status, account: auth.account, approvalCode: auth.code,
      connected: this.client?.connected ?? false, presence: this.client?.presence ?? null,
      message: auth.error ?? compatibility.message ?? this.message,
      localComputerId: this.localComputerId, device: { id: this.auth.deviceId, ...this.profile } };
  }
  async start(): Promise<void> {
    this.profile = await loadDeviceProfile(this.options.directory);
    this.localComputerId = await this.local.computerId();
    try { await this.auth.load(); }
    catch { this.publish(); }
  }
  async signIn(): Promise<ConnectionView> { await this.auth.begin(); return this.view; }
  async signOut(): Promise<ConnectionView> {
    this.client?.close(); this.updates?.close();
    await this.auth.signOut();
    return this.view;
  }
  takeControl(): ConnectionView {
    if (!this.client) throw new Error('Sign in before taking control.');
    this.client.takeControl();
    return this.view;
  }
  async renameDevice(name: string): Promise<ConnectionView> {
    const profile = ControlDeviceProfileSchema.parse({ ...this.profile, name });
    await saveDeviceProfile(this.options.directory, profile);
    this.profile = profile;
    this.client?.renameDevice(profile.name);
    this.publish();
    return this.view;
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
  close(): void { this.auth.close(); this.client?.close(); this.updates?.close(); }

  private synchronize(): void {
    const credential = this.auth.credential;
    if (credential !== this.credential) {
      this.client?.close(); this.updates?.close(); this.updates = undefined;
      this.client = undefined;
      this.credential = credential;
      this.message = undefined;
      if (credential) {
        if (this.options.release) {
          this.updates = new DesktopUpdates({ apiUrl: this.options.apiUrl, credential, deviceId: this.auth.deviceId,
            releaseId: this.options.release, changed: () => this.publish() });
          this.updates.start();
        }
        const client = new RoomClient({ url: new URL('/api/room', this.options.apiUrl).toString(),
          deviceId: this.auth.deviceId, explicitControl: true, release: this.options.release, requestId: uuidv7,
          deviceProfile: this.profile,
          socket: (url) => new WebSocket(url, { headers: { Authorization: `Bearer ${credential}` } }),
        });
        this.client = client;
        client.subscribe((event) => {
          if (this.client !== client) return;
          if (event.type === 'connection') {
            this.message = event.reason; this.publish();
            void this.local.computerId().then(id => {
              if (this.client !== client || id === this.localComputerId) return;
              this.localComputerId = id; this.publish();
            });
          }
          for (const listener of this.listeners) listener(event);
        });
        client.start();
      }
    }
    this.publish();
  }
  private publish(): void { this.options.emit({ type: 'connection', connection: this.view }); }
}
