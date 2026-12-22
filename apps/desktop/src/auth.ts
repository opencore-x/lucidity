import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { isHostedApiUrl } from '@lucidity/shared';

const AccountSchema = z.object({ id: z.string().uuid(), name: z.string(), email: z.string(),
  avatarUrl: z.string().nullable().optional(),
});
const PairingSchema = z.object({ id: z.string().uuid(), code: z.string().regex(/^[A-F0-9]{24}$/), expiresAt: z.string().datetime() });
const StoredSchema = PairingSchema.extend({
  apiUrl: z.string().url(), secret: z.string().regex(/^[a-f0-9]{64}$/),
  key: z.string().regex(/^luc_pc_[a-f0-9]{64}$/), account: AccountSchema.optional(),
});
type Stored = z.infer<typeof StoredSchema>;
export type DesktopAccount = z.infer<typeof AccountSchema>;
export interface AuthView {
  status: 'signed-out' | 'waiting' | 'signed-in';
  account?: DesktopAccount;
  code?: string;
  expiresAt?: string;
  error?: string;
}
export interface CredentialEncryption {
  available(): Promise<boolean>;
  encrypt(value: string): Promise<Buffer>;
  decrypt(value: Buffer): Promise<string>;
}
interface Options {
  directory: string;
  apiUrl: string;
  webUrl: string;
  name: string;
  encryption: CredentialEncryption;
  openBrowser(url: string): Promise<void>;
  changed(view: AuthView): void;
  /** Runs once when a browser approval is saved, so the app can come back to the front. */
  approved?(): void;
  fetch?: typeof fetch;
  pollMs?: number;
}

/** System-browser approval issues an ordinary revocable Lucidity credential.
 * Only main can read it. The desktop never sends a daemon hello or changes the
 * paired-computer record. Pending approval survives an app restart, encrypted. */
export class DesktopAuth {
  deviceId = '';
  private saved?: Stored;
  private error?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private busy?: Promise<void>;
  private writing: Promise<void> = Promise.resolve();
  private loadFailed = false;
  private checking = false;
  private readonly file: string;
  constructor(private readonly options: Options) {
    for (const address of [options.apiUrl, options.webUrl]) {
      const url = new URL(address);
      if (url.username || url.password || (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))))
        throw new Error('Use a secure Lucidity server.');
    }
    this.file = path.join(options.directory, 'desktop-account.enc');
  }
  get view(): AuthView {
    return {
      status: this.saved?.account ? 'signed-in' : this.saved ? 'waiting' : 'signed-out',
      ...(this.saved?.account ? { account: this.saved.account } : this.saved ? { code: this.saved.code, expiresAt: this.saved.expiresAt } : {}),
      ...(this.error ? { error: this.error } : {}),
    };
  }
  /** Main-process-only; never include this result in IPC or diagnostics. */
  get credential(): string | undefined { return this.saved?.account ? this.saved.key : undefined; }

  async load(): Promise<void> {
    const generation = this.generation;
    await mkdir(this.options.directory, { recursive: true, mode: 0o700 });
    if (generation !== this.generation) return;
    const deviceFile = path.join(this.options.directory, 'desktop-device-id');
    try {
      const id = z.string().uuid().parse((await readFile(deviceFile, 'utf8')).trim());
      if (generation !== this.generation) return;
      this.deviceId = id;
    }
    catch (error) {
      if (generation !== this.generation) return;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Could not read the desktop identity. Its saved data was preserved.');
      this.deviceId = randomUUID();
      await writeFile(deviceFile, this.deviceId, { mode: 0o600, flag: 'wx' });
    }
    if (generation !== this.generation) return;
    try {
      const bytes = await readFile(this.file);
      if (generation !== this.generation) return;
      const available = await this.options.encryption.available();
      if (generation !== this.generation) return;
      if (!available) throw new Error('Unlock your system credential storage, then reopen Lucidity Build.');
      const decrypted = await this.options.encryption.decrypt(bytes);
      if (generation !== this.generation) return;
      let saved = StoredSchema.parse(JSON.parse(decrypted));
      if (saved.apiUrl !== this.options.apiUrl) {
        // Desktop 0.5.1 and earlier saved the hosted API under its old name; it is the same server.
        if (!isHostedApiUrl(saved.apiUrl) || !isHostedApiUrl(this.options.apiUrl))
          throw new Error('This profile belongs to a different Lucidity server. Use its original server to sign out.');
        saved = { ...saved, apiUrl: this.options.apiUrl };
        await this.persist(saved, generation);
        if (generation !== this.generation) return;
      }
      this.saved = saved;
      if (!saved.account) this.schedule();
    } catch (error) {
      if (generation !== this.generation) return;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.loadFailed = true;
        this.error = 'Could not unlock your saved sign-in. Reopen Lucidity Build after unlocking system credential storage. The saved credential was preserved.';
        this.publish();
        throw new Error(this.error);
      }
    }
    this.publish();
  }

  /** Refresh existing sign-ins too; a missing photo or offline API must not block saved work. */
  async refreshAccount(): Promise<void> {
    const saved = this.saved, generation = this.generation;
    if (!saved?.account) return;
    try {
      const response = await this.fetch(new URL('/api/users/me', this.options.apiUrl), {
        headers: { Authorization: `Bearer ${saved.key}` }, redirect: 'error', signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) return;
      const account = AccountSchema.parse(await response.json());
      if (generation !== this.generation || this.saved !== saved || account.id !== saved.account.id) return;
      if (JSON.stringify(account) === JSON.stringify(saved.account)) return;
      const updated = { ...saved, account };
      await this.persist(updated, generation);
      if (generation !== this.generation || this.saved !== saved) return;
      this.saved = updated;
      this.publish();
    } catch { /* Keep the cached profile and connection available while offline. */ }
  }

  begin(): Promise<void> {
    return this.exclusive(async () => {
      if (this.loadFailed) throw new Error('Unlock the saved sign-in before starting another. Its encrypted file was preserved.');
      if (this.saved?.account) return;
      if (!await this.options.encryption.available()) throw new Error('System credential storage is unavailable. Sign-in was not started.');
      if (!this.saved) {
        const secret = randomBytes(32).toString('hex'), key = `luc_pc_${randomBytes(32).toString('hex')}`;
        const hash = (value: string) => createHash('sha256').update(value).digest('hex');
        const pairing = PairingSchema.parse(await this.api('begin', { name: this.options.name, desktop: true, secretHash: hash(secret), keyHash: hash(key) }));
        const saved = { ...pairing, secret, key, apiUrl: this.options.apiUrl };
        try { await this.persist(saved); }
        catch (error) { await this.api('cancel', { id: saved.id, secret }).catch(() => {}); throw error; }
        this.saved = saved;
      }
      this.error = undefined;
      this.publish();
      this.schedule();
      const url = new URL('/connect-computer', this.options.webUrl);
      url.hash = new URLSearchParams({ code: this.saved.code, from: 'desktop' }).toString();
      await this.options.openBrowser(url.toString());
    });
  }

  async checkApproval(): Promise<void> {
    const saved = this.saved, generation = this.generation;
    if (!saved || saved.account || this.checking) return;
    this.checking = true;
    try {
      if (Date.parse(saved.expiresAt) <= Date.now()) throw new Error('Sign-in expired. Cancel this request and start again.');
      const result = z.object({ status: z.enum(['pending', 'approved', 'denied']) }).parse(await this.api('poll', { id: saved.id, secret: saved.secret }));
      if (generation !== this.generation || this.saved !== saved) return;
      if (result.status === 'denied') throw new Error('Sign-in was declined. Cancel this request before trying again.');
      if (result.status === 'approved') {
        const response = await this.fetch(new URL('/api/users/me', this.options.apiUrl), {
          headers: { Authorization: `Bearer ${saved.key}` }, redirect: 'error', signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error('Sign-in could not be verified. Try again.');
        const account = AccountSchema.parse(await response.json());
        if (generation !== this.generation || this.saved !== saved) return;
        const approved = { ...saved, account };
        await this.persist(approved);
        if (generation !== this.generation || this.saved !== saved) return;
        this.saved = approved;
        this.error = undefined;
        this.options.approved?.();
      }
    } catch (error) {
      if (generation === this.generation) this.error = this.message(error);
    } finally {
      this.checking = false;
      if (generation === this.generation) { this.publish(); this.schedule(); }
    }
  }

  /** Cancel also revokes an approved credential. Failures preserve the encrypted
   * revocation proof so the user can retry; do not falsely claim sign-out. */
  signOut(): Promise<void> {
    return this.exclusive(async () => {
      if (this.loadFailed) throw new Error('Unlock the saved sign-in before disconnecting it. Its encrypted file was preserved.');
      ++this.generation;
      clearTimeout(this.timer);
      const saved = this.saved;
      if (saved) {
        // Cancel any pending approval first, then revoke by the credential
        // itself. Approved pairing proofs can be pruned before sign-out.
        await this.api('cancel', { id: saved.id, secret: saved.secret });
        const response = await this.fetch(new URL('/api/auth/computers/disconnect', this.options.apiUrl), {
          method: 'POST', headers: { Authorization: `Bearer ${saved.key}` }, redirect: 'error', signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error('Could not revoke this desktop sign-in. Reconnect and try signing out again.');
      }
      await this.writing.catch(() => {});
      await rm(this.file, { force: true });
      this.saved = undefined;
      this.error = undefined;
      this.publish();
    });
  }

  /** Only called after an authenticated API response confirms this exact key was revoked. */
  forgetRevoked(credential: string): Promise<void> {
    return this.exclusive(async () => {
      if (this.saved?.key !== credential) return;
      ++this.generation;
      clearTimeout(this.timer);
      await this.writing.catch(() => {});
      await rm(this.file, { force: true });
      this.saved = undefined;
      this.error = 'This device was removed. Sign in again.';
      this.publish();
    });
  }

  close(): void { ++this.generation; clearTimeout(this.timer); }

  private get fetch(): typeof fetch { return this.options.fetch ?? fetch; }
  private message(error: unknown): string { return error instanceof Error ? error.message : 'Could not connect to Lucidity. Try again.'; }
  private publish(): void { this.options.changed(this.view); }
  private schedule(): void {
    clearTimeout(this.timer);
    if (this.saved && !this.saved.account && Date.parse(this.saved.expiresAt) > Date.now())
      this.timer = setTimeout(() => void this.checkApproval(), this.options.pollMs ?? 2000);
  }
  private exclusive(operation: () => Promise<void>): Promise<void> {
    const promise = (this.busy ?? Promise.resolve()).catch(() => {}).then(operation)
      .catch((error) => { this.error = this.message(error); this.publish(); throw error; });
    this.busy = promise;
    void promise.finally(() => { if (this.busy === promise) this.busy = undefined; }).catch(() => {});
    return promise;
  }
  private async api(action: 'begin' | 'poll' | 'cancel', body: unknown): Promise<unknown> {
    const response = await this.fetch(new URL(`/api/auth/computers/${action}`, this.options.apiUrl), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof value.error === 'string' ? value.error : 'Could not connect to Lucidity. Try again.');
    return value;
  }
  private persist(value: Stored, generation?: number): Promise<void> {
    const write = this.writing.catch(() => {}).then(async () => {
      if (generation !== undefined && generation !== this.generation) return;
      const bytes = await this.options.encryption.encrypt(JSON.stringify(value));
      if (generation !== undefined && generation !== this.generation) return;
      const temporary = `${this.file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx' });
        if (generation === undefined || generation === this.generation) await rename(temporary, this.file);
      } finally { await rm(temporary, { force: true }); }
    });
    this.writing = write;
    return write;
  }
}
