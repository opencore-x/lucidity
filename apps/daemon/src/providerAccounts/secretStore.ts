import { execFile, spawn } from 'node:child_process';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface SecretStore {
  get(name: string): Promise<string | undefined>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
  /** Where values end up, for telling the user. */
  readonly kind?: 'keychain' | 'file';
}

const NAME = /^[a-z0-9-]{1,64}$/;
const VALUE = /^[\x21\x23-\x26\x28-\x5b\x5d-\x7e]{1,4096}$/;
function checkName(name: string) { if (!NAME.test(name)) throw new Error('Invalid secret name.'); }
function checkValue(value: string) { if (!VALUE.test(value)) throw new Error('Secret contains characters that cannot be stored.'); }

/** macOS Keychain through the `security` tool. The value goes to `security -i` on stdin, never argv. */
export function keychainSecretStore(service: string): SecretStore {
  const find = (name: string) => new Promise<string | undefined>((resolve, reject) => {
    execFile('security', ['find-generic-password', '-s', service, '-a', name, '-w'], { timeout: 10_000 }, (error, stdout) => {
      if (!error) return resolve(stdout.replace(/\n$/, ''));
      // 44 is errSecItemNotFound.
      String((error as { code?: unknown }).code) === '44' ? resolve(undefined) : reject(error);
    });
  });
  const interactive = (command: string) => new Promise<void>((resolve, reject) => {
    const child = spawn('security', ['-i'], { stdio: ['pipe', 'ignore', 'ignore'] });
    const timer = setTimeout(() => child.kill(), 10_000);
    child.once('error', reject);
    child.once('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('Keychain command failed.')); });
    child.stdin.end(`${command}\n`);
  });
  return {
    kind: 'keychain',
    get: name => { checkName(name); return find(name); },
    async set(name, value) {
      checkName(name); checkValue(value);
      await interactive(`add-generic-password -U -s "${service}" -a "${name}" -w "${value}"`);
    },
    async delete(name) {
      checkName(name);
      await interactive(`delete-generic-password -s "${service}" -a "${name}"`).catch(() => {});
    },
  };
}

/** Owner-only files for platforms without a keychain wired in yet. */
export function fileSecretStore(directory: string): SecretStore {
  const file = (name: string) => join(directory, name);
  return {
    kind: 'file',
    async get(name) {
      checkName(name);
      try { return (await readFile(file(name), 'utf8')).trim() || undefined; }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    },
    async set(name, value) {
      checkName(name); checkValue(value);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(file(name), value, { mode: 0o600 });
      await chmod(file(name), 0o600);
    },
    async delete(name) { checkName(name); await rm(file(name), { force: true }); },
  };
}

export function createSecretStore(configDirectory: string, platform: NodeJS.Platform = process.platform): SecretStore {
  return platform === 'darwin' ? keychainSecretStore('my.lucidity.daemon') : fileSecretStore(join(configDirectory, 'secrets'));
}
