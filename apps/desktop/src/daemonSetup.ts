import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { access, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { DaemonReleaseSchema, DaemonUpdateChannelSchema } from '@lucidity/shared';
import type { ConnectionView } from './protocol.js';
import { extractSetupArchive, maxSetupBytes, readSetupArchive, setupArchiveName, setupFile, sha256File, type SetupArchiveSeal } from './daemonSetupArchive.js';

declare const __LUCIDITY_DAEMON_SETUP_SEAL__: SetupArchiveSeal | null;
const setupSeal = typeof __LUCIDITY_DAEMON_SETUP_SEAL__ === 'undefined' ? undefined : __LUCIDITY_DAEMON_SETUP_SEAL__;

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

async function verifyManagedPackage(root: string) {
  const { file, info } = await setupFile(root, 'lucidity/package.json');
  if (info.size > 4 * 1024 * 1024) throw Error('Invalid setup package metadata.');
  const pkg = JSON.parse(await readFile(file, 'utf8'));
  if (pkg.name !== '@opencorelabs/lucidity' || pkg.lucidityUpdate?.protocol !== 1) throw Error('Setup requires a managed release.');
}

async function verifySetupFiles(root: string, files: Record<string, string>) {
  let bytes = 0;
  for (const [relative, hash] of Object.entries(files)) {
    const { file, info } = await setupFile(root, relative);
    if ((bytes += info.size) > maxSetupBytes || await sha256File(file) !== hash) throw Error('Setup payload verification failed.');
  }
  await verifyManagedPackage(root);
}

async function verifyRetainedInventory(root: string, files: Record<string, string>) {
  const directories = new Set<string>();
  for (const relative of Object.keys(files)) {
    const parts = relative.split('/');
    for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join('/'));
  }
  const visit = async (prefix: string) => {
    for (const entry of await readdir(path.join(root, prefix), { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory() && directories.has(name)) await visit(name + '/');
      else if (!entry.isFile() || !Object.hasOwn(files, name) && name !== 'manifest.json' && name !== 'bootstrap.json')
        throw Error('Unexpected retained setup file.');
    }
  };
  await visit('');
}

/** The bundled setup's private session, handed over on its stdout pipe by `updates setup CONFIG --app`. */
const HandoffSchema = z.object({ lucidityBuildSetup: z.literal(1),
  origin: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/), token: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
interface AppSession { child: ChildProcess; origin: string; token: string; exited: Promise<number | null>; closed: boolean; code?: string }
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Only the signed app's payload supplies executable paths and release trust. */
export class DesktopDaemonSetup {
  private running?: Promise<void>;
  private finishing?: Promise<void>;
  private preparing?: Promise<AppSession | undefined>;
  private session?: AppSession;
  private message?: string;
  private readonly timing: { handoffMs: number; accountMs: number; approvalMs: number; pollMs: number };
  constructor(private readonly options: {
    payload: string; retained: string; managed: string; apiUrl: string;
    target?: string;
    view: () => ConnectionView;
    launch?: (executable: string, args: string[], apiUrl: string, app: boolean) => ChildProcess;
    /** Called when setup closes cleanly, so the app can come back to the front. */
    finished?: () => void;
    /** Opens the bundled setup's own page when the app can't finish setup by itself. */
    openBrowser?: (url: string) => Promise<void>;
    /** Whether this computer already has an agent configuration. */
    configured?: () => Promise<boolean>;
    fetch?: typeof fetch;
    timing?: Partial<DesktopDaemonSetup['timing']>;
  }) {
    this.timing = { handoffMs: 30_000, accountMs: 60_000, approvalMs: 60_000, pollMs: 1_500, ...options.timing };
  }

  private async payload(format: 'archive' | 'directory' = 'archive') {
    const root = await realpath(this.options.payload);
    const { file, info } = await setupFile(root, 'manifest.json');
    if (info.size > 4 * 1024 * 1024) throw Error('Invalid setup payload.');
    const raw = await readFile(file, 'utf8');
    const id = createHash('sha256').update(raw).digest('hex');
    if (format === 'archive' && (setupSeal === null || (setupSeal && setupSeal.manifestSha256 !== id)))
      throw Error('Setup inventory differs from this app.');
    const manifest = DaemonSetupManifestSchema.parse(JSON.parse(raw));
    if (manifest.platform !== (this.options.target ?? `${process.platform}-${process.arch}`) || manifest.apiUrl !== this.options.apiUrl
      || !manifest.bootstrap.release.platforms.some(value => value === manifest.platform)) throw Error('Setup payload does not match this app.');
    const node = manifest.platform.startsWith('win32-') ? 'node.exe' : 'node';
    for (const required of [node, 'lucidity/dist/index.js', 'lucidity/package.json', 'npm/bin/npm-cli.js'])
      if (!Object.hasOwn(manifest.files, required)) throw Error('Setup payload is incomplete.');
    const names = new Set<string>();
    for (const relative of Object.keys(manifest.files)) {
      const name = relative.toLowerCase();
      if (names.has(name) || ![node, 'node-LICENSE'].includes(relative) && !relative.startsWith('lucidity/') && !relative.startsWith('npm/'))
        throw Error('Unexpected or colliding setup file.');
      if (name.split('/').some(part => /^(?:\.git|\.npmrc|\.env.*)$/.test(part) || /[. ]$/.test(part)
        || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/.test(part)) || /\.(p8|p12|key)$/.test(name))
        throw Error('Unsafe setup file.');
      names.add(name);
    }
    if (format === 'archive') await setupFile(root, setupArchiveName);
    return { manifest, node, raw, id, root };
  }

  /** Build inputs are signed and finalized as a tree. Installed resources use the archive format. */
  async verifyPayload(format: 'archive' | 'directory' = 'directory', seal?: SetupArchiveSeal) {
    const value = await this.payload(format);
    if (format === 'archive') {
      if (seal && seal.manifestSha256 !== value.id) throw Error('Setup inventory verification failed.');
      const archive = await readSetupArchive(value.root, value.manifest.files, seal?.archiveSha256);
      return { ...value, ...archive };
    }
    await verifySetupFiles(value.root, value.manifest.files);
    return value;
  }

  async state(): Promise<DaemonSetupState> {
    const running = !!this.running || !!this.finishing;
    try { await this.payload(); return { available: true, running, message: this.message }; }
    catch { return { available: false, running, message: 'This build does not include computer setup yet. You can explore Lucidity and finish setup after updating the app.' }; }
  }

  async start(): Promise<DaemonSetupState> {
    if (this.running || this.finishing) return this.state();
    this.assertAccount();
    const session = this.session;
    if (session && !session.closed && this.options.openBrowser) {
      // The setup started at sign-in is still waiting; finish it on its own page.
      await this.options.openBrowser(`${session.origin}/#session=${session.token}`);
      this.message = 'Finish connecting this computer in the browser. This window continues when it connects.';
      return this.state();
    }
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
    const { manifest, node, raw, id, root } = await this.payload();
    await mkdir(this.options.retained, { recursive: true, mode: 0o700 });
    const store = await realpath(this.options.retained);
    const retained = path.join(store, id);
    const inventory = 'manifest.json', config = 'bootstrap.json';
    const seed = path.join(retained, config);
    const contents = JSON.stringify({ schema: 1, ...manifest.bootstrap, directory: this.options.managed,
      npmCli: path.join(retained, 'npm/bin/npm-cli.js'), bundledRuntime: { directory: retained, manifestSha256: id } });
    const verifyRetained = async () => {
      if (await realpath(retained) !== retained) throw Error('Retained setup directory changed.');
      await verifyRetainedInventory(retained, manifest.files);
      await verifySetupFiles(retained, manifest.files);
      for (const [name, expected] of [[inventory, raw], [config, contents]] as const) {
        const { file, info } = await setupFile(retained, name);
        if (info.size !== Buffer.byteLength(expected) || await readFile(file, 'utf8') !== expected)
          throw Error('Retained setup metadata changed.');
      }
    };
    if (await lstat(retained).then(() => true, error => {
      if (error.code !== 'ENOENT') throw error;
      return false;
    })) {
      await verifyRetained();
    } else {
      const staging = await mkdtemp(path.join(store, '.setup-'));
      try {
        await extractSetupArchive(root, manifest.files, node, staging, setupSeal?.archiveSha256);
        await verifyManagedPackage(staging);
        await writeFile(path.join(staging, inventory), raw, { flag: 'wx', mode: 0o600 });
        await writeFile(path.join(staging, config), contents, { flag: 'wx', mode: 0o600 });
        try { await rename(staging, retained); }
        catch (error) {
          if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
          // Another setup may have promoted a complete slot while we were expanding.
          if (!await lstat(retained).then(() => true, () => false)) throw error;
          await verifyRetained();
        }
      } finally { await rm(staging, { recursive: true, force: true }); }
    }
    return { executable: path.join(retained, node), args: [path.join(retained, 'lucidity/dist/index.js'), 'updates', 'setup', seed] };
  }

  /** Starts the bundled setup in the background, ready for the next sign-in. */
  prepare(): Promise<AppSession | undefined> {
    if (this.session && !this.session.closed) return Promise.resolve(this.session);
    return this.preparing ??= this.spawnSession().catch(() => undefined).finally(() => { this.preparing = undefined; });
  }

  private async spawnSession(): Promise<AppSession> {
    if (await this.isConfigured()) throw Error('This computer is already set up.');
    const { executable, args } = await this.retain();
    const child = this.launch(executable, [...args, '--app'], true);
    const exited = new Promise<number | null>(resolve => {
      child.once('exit', code => resolve(code));
      child.once('error', () => resolve(null));
    });
    try {
      const handoff = await new Promise<z.infer<typeof HandoffSchema>>((resolve, reject) => {
        let buffer = '';
        const timer = setTimeout(() => reject(Error('Setup did not start.')), this.timing.handoffMs);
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

  private async isConfigured() {
    if (this.options.configured) return this.options.configured();
    return access(path.join(homedir(), '.lucidity', 'config.json')).then(() => true, () => false);
  }

  private async call(session: AppSession, route: string, body: unknown = {}) {
    const response = await (this.options.fetch ?? fetch)(`${session.origin}/api/${route}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000), body: JSON.stringify(body),
      headers: { Origin: session.origin, 'X-Setup-Token': session.token, 'Content-Type': 'application/json' },
    });
    const value = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) throw Error(typeof value.error === 'string' ? value.error : 'Setup could not continue.');
    return value;
  }

  /** Starts this computer's pairing for the app's sign-in, so one browser approval covers both.
   * Returns nothing when the computer is set up already or setup isn't ready; sign-in then
   * continues alone and the older setup button stays available. */
  async companionCode(): Promise<string | undefined> {
    if (this.running || this.finishing) return;
    try {
      await this.payload();
      const session = await Promise.race([this.prepare(), delay(this.timing.handoffMs).then(() => undefined)]);
      if (!session || session.closed) return;
      const state = await this.call(session, 'state');
      if (state.existing === true) { session.child.kill(); return; }
      const code = z.string().regex(/^[A-F0-9]{24}$/).parse((await this.call(session, 'begin')).code);
      session.code = code;
      return code;
    } catch { return; }
  }

  /** After the app's sign-in is approved, finish the computer it paired alongside. */
  afterSignIn(): void {
    const session = this.session;
    if (!session?.code || session.closed || this.finishing || this.running) return;
    this.finishing = this.finishSession(session).catch(() => {
      this.message = 'Computer setup needs another step. Open setup to finish it.';
    }).finally(() => { this.finishing = undefined; });
  }

  private async finishSession(session: AppSession) {
    this.message = 'Connecting this computer…';
    let view = this.options.view();
    for (const deadline = Date.now() + this.timing.accountMs; !(view.auth === 'signed-in' && view.connected && view.presence?.computer !== undefined);) {
      if (Date.now() > deadline || session.closed) throw Error('Account not ready.');
      await delay(this.timing.pollMs);
      view = this.options.view();
    }
    const other = view.presence?.computer;
    if (other && other.id !== view.localComputerId) {
      // One paired computer per account. Revoke this request rather than replace it.
      await this.call(session, 'cancel').catch(() => session.child.kill());
      this.message = 'Your account already has another paired computer. Use that connection; setup will not replace it.';
      return;
    }
    for (const deadline = Date.now() + this.timing.approvalMs;;) {
      const status = (await this.call(session, 'poll')).status;
      if (status === 'approved') break;
      if (status === 'denied') {
        await this.call(session, 'cancel').catch(() => session.child.kill());
        this.message = 'This computer wasn’t connected. Set it up again when you’re ready.';
        return;
      }
      if (Date.now() > deadline || session.closed) throw Error('Not approved.');
      await delay(this.timing.pollMs);
    }
    this.message = 'Switching everything on…';
    await this.call(session, 'finish');
    this.message = 'Starting the background agent…';
    await this.call(session, 'start-background');
    await Promise.race([session.exited, delay(15_000)]);
  }

  /** The setup server closes itself after 30 minutes; quitting the app closes it sooner. */
  dispose() {
    if (!this.finishing && this.session && !this.session.closed) this.session.child.kill();
  }
}
