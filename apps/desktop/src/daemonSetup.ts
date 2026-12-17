import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { DaemonReleaseSchema, DaemonUpdateChannelSchema } from '@lucidity/shared';
import type { ConnectionView } from './protocol.js';

export interface DaemonSetupState { available: boolean; running: boolean; message?: string }
const https = z.string().url().refine(value => {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search;
});
const relativeFile = z.string().min(1).max(240).refine(value =>
  value.split('/').every(part => /^[a-zA-Z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..'));
export const DaemonSetupManifestSchema = z.object({
  schema: z.literal(1), platform: z.string(), apiUrl: https,
  files: z.record(relativeFile, z.string().regex(/^[a-f0-9]{64}$/)).refine(files => Object.keys(files).length > 0 && Object.keys(files).length <= 20000),
  bootstrap: z.object({ channel: DaemonUpdateChannelSchema, feedUrl: https,
    keys: z.record(z.string().min(1).max(100), z.string().max(4096)).refine(keys => {
      try { return Object.keys(keys).length > 0 && Object.values(keys).every(key =>
        key.startsWith('-----BEGIN PUBLIC KEY-----') && createPublicKey(key).asymmetricKeyType === 'ed25519'); }
      catch { return false; }
    }), release: DaemonReleaseSchema,
  }).strict(),
}).strict();

/** The bundled setup's private session, handed over on its stdout pipe by `updates setup CONFIG --app`. */
const HandoffSchema = z.object({ lucidityBuildSetup: z.literal(1),
  origin: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/), token: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
interface AppSession { child: ChildProcess; origin: string; token: string; exited: Promise<number | null>; closed: boolean }
export type SetupCall = (route: 'state' | 'begin' | 'finish' | 'poll' | 'start-background', body?: unknown) => Promise<Record<string, unknown>>;

/** Only the signed app's payload supplies executable paths and release trust. */
export class DesktopDaemonSetup {
  private running?: Promise<void>;
  private local = false;
  private session?: AppSession;
  private message?: string;

  constructor(private readonly options: {
    payload: string; retained: string; managed: string; apiUrl: string;
    target?: string;
    view: () => ConnectionView;
    launch?: (executable: string, args: string[], apiUrl: string, app: boolean) => ChildProcess;
    /** Called when setup closes cleanly, so the app can come back to the front. */
    finished?: () => void;
    fetch?: typeof fetch;
    handoffMs?: number;
  }) {}

  private async payload() {
    const file = path.join(this.options.payload, 'manifest.json');
    if ((await stat(file)).size > 4 * 1024 * 1024) throw Error('Invalid setup payload.');
    const raw = await readFile(file, 'utf8');
    const manifest = DaemonSetupManifestSchema.parse(JSON.parse(raw));
    if (manifest.platform !== (this.options.target ?? `${process.platform}-${process.arch}`) || manifest.apiUrl !== this.options.apiUrl
      || !manifest.bootstrap.release.platforms.some(value => value === manifest.platform)) throw Error('Setup payload does not match this app.');
    const node = manifest.platform.startsWith('win32-') ? 'node.exe' : 'node';
    for (const required of [node, 'lucidity/dist/index.js', 'lucidity/package.json', 'npm/bin/npm-cli.js'])
      if (!manifest.files[required]) throw Error('Setup payload is incomplete.');
    return { manifest, node, raw, id: createHash('sha256').update(raw).digest('hex') };
  }

  async verifyPayload() {
    const value = await this.payload();
    const root = await realpath(this.options.payload);
    for (const [relative, hash] of Object.entries(value.manifest.files)) {
      if (![value.node, 'node-LICENSE'].includes(relative) && !relative.startsWith('lucidity/') && !relative.startsWith('npm/')) throw Error('Unexpected setup file.');
      if (relative.split('/').some(part => part === '.git' || part.startsWith('.env')) || /\.(p8|p12|key)$/i.test(relative)) throw Error('Private setup file.');
      const file = path.join(root, relative);
      if (await realpath(file) !== file || !(await stat(file)).isFile()
        || createHash('sha256').update(await readFile(file)).digest('hex') !== hash) throw Error('Setup payload verification failed.');
    }
    const pkg = JSON.parse(await readFile(path.join(root, 'lucidity/package.json'), 'utf8'));
    if (pkg.name !== '@opencorelabs/lucidity' || pkg.lucidityUpdate?.protocol !== 1) throw Error('Setup requires a managed release.');
    return value;
  }

  async state(): Promise<DaemonSetupState> {
    const running = !!this.running || this.local;
    try { await this.payload(); return { available: true, running, message: this.message }; }
    catch { return { available: false, running, message: 'Update Lucidity to set up this computer.' }; }
  }

  async start(): Promise<DaemonSetupState> {
    if (this.running || this.local) return this.state();
    this.assertAccount();
    this.message = 'Preparing setup. Finish connecting your account in the browser when it opens.';
    this.running = this.run().catch(() => {
      this.message = 'Computer setup could not finish. Your saved pairing is kept. Try again, or return to the setup browser for details.';
    }).finally(() => { this.running = undefined; });
    return this.state();
  }

  private assertAccount(expected?: string) {
    const view = this.options.view();
    if (view.auth !== 'signed-in' || !view.account?.id || (expected && view.account.id !== expected)
      || !view.connected || view.presence?.computer === undefined) throw Error('Reconnect your account before setting up this computer.');
    if (view.presence.computer && view.presence.computer.id !== view.localComputerId)
      throw Error('Your account already has another paired computer. Use that connection; setup will not replace it.');
    return view.account.id;
  }

  private async run() {
    const account = this.assertAccount();
    const { executable, args } = await this.retain();
    this.assertAccount(account);
    await new Promise<void>((resolve, reject) => {
      const child = this.launch(executable, args, false);
      child.once('error', reject);
      child.once('exit', code => code === 0 ? resolve() : reject(Error('Setup exited.')));
    });
    this.message = 'Setup closed. Waiting for this computer to connect.';
    this.options.finished?.();
  }

  private launch(executable: string, args: string[], app: boolean) {
    const launch = this.options.launch ?? ((executable, args, apiUrl, app) => {
      const env: NodeJS.ProcessEnv = { ...process.env, LUCIDITY_API_URL: apiUrl };
      delete env.NODE_OPTIONS; delete env.NODE_PATH;
      return spawn(executable, args, { shell: false, windowsHide: true, stdio: app ? ['ignore', 'pipe', 'ignore'] : 'ignore', env });
    });
    return launch(executable, args, this.options.apiUrl, app);
  }

  private async retain() {
    const { manifest, node, raw, id } = await this.verifyPayload();
    const root = await realpath(this.options.payload);
    await mkdir(this.options.retained, { recursive: true, mode: 0o700 });
    const retained = path.join(await realpath(this.options.retained), id);
    // Retain Node/npm outside the desktop bundle so app upgrades cannot remove the supervisor runtime.
    for (const [relative, hash] of Object.entries(manifest.files)) {
      const source = path.join(root, relative);
      const info = await stat(source);
      if (await realpath(source) !== source || !info.isFile()) throw Error('Setup files must be regular files.');
      const bytes = await readFile(source);
      if (createHash('sha256').update(bytes).digest('hex') !== hash) throw Error('Setup payload verification failed.');
      const target = path.join(retained, relative);
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      if (await realpath(path.dirname(target)) !== path.dirname(target)) throw Error('Retained setup directory changed.');
      try { await writeFile(target, bytes, { flag: 'wx', mode: relative === node || (info.mode & 0o111) ? 0o700 : 0o600 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      if (await realpath(target) !== target || createHash('sha256').update(await readFile(target)).digest('hex') !== hash)
        throw Error('Retained setup files changed.');
    }
    const pkg = JSON.parse(await readFile(path.join(retained, 'lucidity/package.json'), 'utf8'));
    if (pkg.name !== '@opencorelabs/lucidity' || pkg.lucidityUpdate?.protocol !== 1) throw Error('Setup requires a managed release.');
    const seed = path.join(retained, 'bootstrap.json');
    const inventory = path.join(retained, 'manifest.json');
    try { await writeFile(inventory, raw, { flag: 'wx', mode: 0o600 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    if (await realpath(inventory) !== inventory || createHash('sha256').update(await readFile(inventory)).digest('hex') !== id)
      throw Error('Retained setup inventory changed.');
    const contents = JSON.stringify({ schema: 1, ...manifest.bootstrap, directory: this.options.managed,
      npmCli: path.join(retained, 'npm/bin/npm-cli.js'), bundledRuntime: { directory: retained, manifestSha256: id } });
    try { await writeFile(seed, contents, { flag: 'wx', mode: 0o600 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || await readFile(seed, 'utf8') !== contents) throw error; }
    if (await realpath(seed) !== seed) throw Error('Retained setup configuration changed.');
    return { executable: path.join(retained, node), args: [path.join(retained, 'lucidity/dist/index.js'), 'updates', 'setup', seed] };
  }

  /** Keep the handoff token in main. Never open a second pairing page or
   * cancel a pending credential when setup loses its network connection. */
  async withSession<T>(work: (call: SetupCall) => Promise<T>): Promise<T> {
    if (this.local || this.running) throw Error('Computer setup is already running.');
    this.local = true;
    try {
      const session = await this.spawnSession();
      return await work((route, body) => this.call(session, route, body));
    } finally {
      this.dispose();
      this.local = false;
    }
  }

  private async spawnSession(): Promise<AppSession> {
    const { executable, args } = await this.retain();
    const child = this.launch(executable, [...args, '--app'], true);
    const exited = new Promise<number | null>(resolve => {
      child.once('exit', code => resolve(code));
      child.once('error', () => resolve(null));
    });
    try {
      const handoff = await new Promise<z.infer<typeof HandoffSchema>>((resolve, reject) => {
        let buffer = '';
        const timer = setTimeout(() => reject(Error('Setup did not start.')), this.options.handoffMs ?? 300_000);
        child.stdout?.setEncoding('utf8');
        child.stdout?.on('data', (chunk: string) => {
          buffer += chunk;
          const end = buffer.indexOf('\n');
          if (end < 0) { if (buffer.length > 4096) { clearTimeout(timer); reject(Error('Setup sent an invalid session.')); } return; }
          clearTimeout(timer);
          try { resolve(HandoffSchema.parse(JSON.parse(buffer.slice(0, end)))); }
          catch { reject(Error('Setup sent an invalid session.')); }
        });
        void exited.then(() => { clearTimeout(timer); reject(Error('Setup exited.')); });
      });
      const session: AppSession = { child, ...handoff, exited, closed: false };
      this.session = session;
      void exited.then(code => {
        session.closed = true;
        if (this.session === session) this.session = undefined;
        if (code === 0) {
          this.message = 'Setup closed. Waiting for this computer to connect.';
          this.options.finished?.();
        }
      });
      return session;
    } catch (error) {
      child.kill();
      throw error;
    }
  }

  private async call(session: AppSession, route: string, body: unknown = {}) {
    if (session.closed) throw Error('Setup closed.');
    const response = await (this.options.fetch ?? fetch)(`${session.origin}/api/${route}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000), body: JSON.stringify(body),
      headers: { Origin: session.origin, 'X-Setup-Token': session.token, 'Content-Type': 'application/json' },
    });
    const value = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) throw Error(typeof value.error === 'string' ? value.error : 'Setup could not continue.');
    if (route === 'start-background') {
      // Service startup was accepted. Allow normal lock cleanup on exit.
      if (this.session === session) this.session = undefined;
    }
    return value;
  }

  dispose() {
    if (this.session && !this.session.closed) this.session.child.kill();
  }
}
