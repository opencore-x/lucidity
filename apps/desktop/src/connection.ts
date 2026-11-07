import { WebSocket } from 'ws';
import { uuidv7 } from 'uuidv7';
import { RoomClient, type RoomClientEvent } from '@lucidity/shared/room-client';
import { DesktopAuth, type CredentialEncryption } from './auth.js';
import type { ConnectionView, HostEvent } from './protocol.js';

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
  readonly auth: DesktopAuth;
  client?: RoomClient;
  private credential?: string;
  private message?: string;
  private readonly listeners = new Set<(event: RoomClientEvent) => void>();
  constructor(private readonly options: Options) {
    this.auth = new DesktopAuth({ ...options, changed: () => this.synchronize() });
  }
  get view(): ConnectionView {
    const auth = this.auth.view;
    return { auth: auth.status, account: auth.account, approvalCode: auth.code,
      connected: this.client?.connected ?? false, presence: this.client?.presence ?? null,
      message: auth.error ?? this.message };
  }
  async start(): Promise<void> {
    try { await this.auth.load(); }
    catch { this.publish(); }
  }
  async signIn(): Promise<ConnectionView> { await this.auth.begin(); return this.view; }
  async signOut(): Promise<ConnectionView> {
    this.client?.close();
    await this.auth.signOut();
    return this.view;
  }
  takeControl(): ConnectionView {
    if (!this.client) throw new Error('Sign in before taking control.');
    this.client.takeControl();
    return this.view;
  }
  subscribe(listener: (event: RoomClientEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  close(): void { this.auth.close(); this.client?.close(); }

  private synchronize(): void {
    const credential = this.auth.credential;
    if (credential !== this.credential) {
      this.client?.close();
      this.client = undefined;
      this.credential = credential;
      this.message = undefined;
      if (credential) {
        const client = new RoomClient({ url: new URL('/api/room', this.options.apiUrl).toString(),
          deviceId: this.auth.deviceId, release: this.options.release, requestId: uuidv7,
          socket: (url) => new WebSocket(url, { headers: { Authorization: `Bearer ${credential}` } }),
        });
        this.client = client;
        client.subscribe((event) => {
          if (this.client !== client) return;
          if (event.type === 'connection') { this.message = event.reason; this.publish(); }
          for (const listener of this.listeners) listener(event);
        });
        client.start();
      }
    }
    this.publish();
  }
  private publish(): void { this.options.emit({ type: 'connection', connection: this.view }); }
}
