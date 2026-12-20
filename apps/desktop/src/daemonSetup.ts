import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { DaemonReleaseSchema, DaemonUpdateChannelSchema } from '@lucidity/shared';
import type { ConnectionView } from './protocol.js';
import { extractSetupArchive, maxSetupBytes, readSetupArchive, setupArchiveName, setupFile, sha256File, type SetupArchiveSeal } from './daemonSetupArchive.js';

declare const __LUCIDITY_DAEMON_SETUP_SEAL__: SetupArchiveSeal | null;
const setupSeal = typeof __LUCIDITY_DAEMON_SETUP_SEAL__ === 'undefined' ? undefined : __LUCIDITY_DAEMON_SETUP_SEAL__;
const setupCli = 'lucidity/bin/lucidity.js';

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
    for (const required of [node, setupCli, 'lucidity/dist/index.js', 'lucidity/package.json', 'npm/bin/npm-cli.js'])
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
    return { executable: path.join(retained, node), args: [path.join(retained, setupCli), 'updates', 'setup', seed] };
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
