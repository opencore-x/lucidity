import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, open, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

export interface NoteVault { id: string; name: string; path: string }
export interface NoteFile { path: string; text: string; version: string }
export interface NoteEntry { path: string; title: string; modified: number }
export interface NoteIndex { notes: NoteEntry[]; folders: string[]; truncated: boolean }
export type NoteSave = { ok: true; file: NoteFile } | { ok: false; disk: NoteFile | null };
export interface NotesRequests {
  noteVault: { input: void; output: NoteVault | null };
  noteChooseVault: { input: void; output: NoteVault | null };
  noteList: { input: { vaultId: string; query?: string }; output: NoteIndex };
  noteRead: { input: { vaultId: string; path: string }; output: NoteFile };
  noteSave: { input: { vaultId: string; path: string; text: string; version: string | null }; output: NoteSave };
  noteImport: { input: { vaultId: string; folder: string; attachment?: boolean }; output: { path: string } | null };
  noteExport: { input: { vaultId: string; path: string }; output: boolean };
  noteOpenAttachment: { input: { vaultId: string; path: string }; output: void };
}
const scope = { vaultId: z.string().regex(/^[a-f0-9]{64}$/) }, relative = z.string().min(1).max(1000);
const inputs = {
  noteVault: z.void(), noteChooseVault: z.void(),
  noteList: z.object({ ...scope, query: z.string().max(500).optional() }).strict(),
  noteRead: z.object({ ...scope, path: relative }).strict(),
  noteSave: z.object({ ...scope, path: relative, text: z.string().max(2_000_000), version: z.string().regex(/^[a-f0-9]{64}$/).nullable() }).strict(),
  noteImport: z.object({ ...scope, folder: z.string().max(1000), attachment: z.boolean().optional() }).strict(),
  noteExport: z.object({ ...scope, path: relative }).strict(),
  noteOpenAttachment: z.object({ ...scope, path: relative }).strict(),
};
export const noteMethods = new Set(Object.keys(inputs));
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const attachmentExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.txt', '.csv']);
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
function parts(relativePath: string) {
  const values = relativePath.split('/');
  if (path.isAbsolute(relativePath) || relativePath.includes('\\') || values.some(p => !p || p.startsWith('.') || /[\x00-\x1f:<>"|?*]/.test(p)))
    throw Error('Choose a path inside the vault, without hidden folders or parent segments.');
  return values;
}
export class NotesService {
  private queue = Promise.resolve<unknown>(undefined);
  constructor(private readonly options: {
    directory: string; account: () => string | undefined;
    chooseDirectory: () => Promise<string | undefined>;
    chooseImport: (attachment: boolean) => Promise<string | undefined>;
    chooseExport: (name: string) => Promise<string | undefined>;
    openAttachment: (file: string) => Promise<void>;
  }) {}

  async call(method: string, value: unknown): Promise<unknown> {
    if (!Object.hasOwn(inputs, method)) throw Error('Unsupported Notes operation.');
    const input = inputs[method as keyof NotesRequests].parse(value);
    const account = this.options.account();
    if (!account) throw Error('Sign in to use Notes.');
    const execute = async () => {
      const result = await this.perform(method as keyof NotesRequests, input, account);
      this.assertAccount(account); return result;
    };
    if (['noteSave', 'noteChooseVault', 'noteImport', 'noteExport'].includes(method)) {
      const next = this.queue.then(execute, execute); this.queue = next.catch(() => {}); return next;
    }
    return execute();
  }
  private assertAccount(account: string) { if (this.options.account() !== account) throw Error('Account changed. Reopen Notes.'); }
  private config(account: string) { return path.join(this.options.directory, `notes-vault-${hash(account)}.json`); }
  private async vault(account: string): Promise<NoteVault | null> {
    this.assertAccount(account);
    let root: string;
    try { root = z.object({ root: z.string() }).parse(JSON.parse(await readFile(this.config(account), 'utf8'))).root; }
    catch (error) { if (missing(error)) return null; throw Error('The saved vault could not be read. Choose your vault again.'); }
    const canonical = await realpath(root);
    if (canonical !== root || !(await lstat(root)).isDirectory()) throw Error('The vault moved or became a link. Choose it again.');
    return { id: hash(`${account}\0${root}`), name: path.basename(root), path: root };
  }
  private async target(root: string, name: string, allowMissing = false) {
    const segments = parts(name); let current = root;
    for (let n = 0; n < segments.length; n++) {
      current = path.join(current, segments[n]);
      try {
        const entry = await lstat(current);
        if (entry.isSymbolicLink() || (n < segments.length - 1 && !entry.isDirectory())) throw Error('Links and non-folder parents cannot be used in Notes.');
      } catch (error) { if (!(allowMissing && n === segments.length - 1 && missing(error))) throw error; }
    }
    return current;
  }
  private async read(root: string, name: string): Promise<NoteFile> {
    if (path.extname(name).toLowerCase() !== '.md') throw Error('Choose a Markdown (.md) note.');
    const file = await this.target(root, name), handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 2_000_000) throw Error('Open a Markdown note smaller than 2 MB.');
      const bytes = await handle.readFile();
      return { path: name, text: bytes.toString('utf8'), version: hash(bytes) };
    } finally { await handle.close(); }
  }
  private async perform(method: keyof NotesRequests, raw: unknown, account: string): Promise<unknown> {
    this.assertAccount(account);
    if (method === 'noteChooseVault') {
      const selected = await this.options.chooseDirectory(); if (!selected) return null;
      const root = await realpath(selected); if (!(await lstat(root)).isDirectory()) throw Error('Choose a vault folder.');
      this.assertAccount(account);
      await mkdir(this.options.directory, { recursive: true });
      const config = this.config(account), temp = `${config}.${randomUUID()}.tmp`;
      try { await writeFile(temp, JSON.stringify({ root }), { mode: 0o600, flag: 'wx' }); this.assertAccount(account); await rename(temp, config); }
      finally { await unlink(temp).catch(() => {}); }
      return this.vault(account);
    }
    const vault = await this.vault(account);
    if (method === 'noteVault') return vault;
    const input = raw as { vaultId: string; path: string; query?: string; text: string; version: string | null; folder: string; attachment?: boolean };
    if (!vault || input.vaultId !== vault.id) throw Error('The vault changed. Reopen Notes.');
    const root = vault.path;
    if (method === 'noteRead') return this.read(root, input.path);
    if (method === 'noteList') {
      const result: NoteIndex = { notes: [], folders: [''], truncated: false };
      const query = input.query?.trim().toLocaleLowerCase(); let visited = 0, bytes = 0;
      const walk = async (folder: string, depth: number): Promise<void> => {
        if (depth > 20) { result.truncated = true; return; }
        const directory = folder ? await this.target(root, folder) : root;
        for (const entry of await readdir(directory, { withFileTypes: true })) {
          if (++visited > 10_000) { result.truncated = true; return; }
          if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
          const name = folder ? `${folder}/${entry.name}` : entry.name;
          if (entry.isDirectory()) { result.folders.push(name); await walk(name, depth + 1); }
          else if (entry.isFile() && path.extname(name).toLowerCase() === '.md') {
            const file = await this.target(root, name), stat = await lstat(file);
            let text = '';
            if (stat.size <= 2_000_000 && bytes + stat.size <= 50_000_000) { text = (await this.read(root, name)).text; bytes += stat.size; }
            else if (query) result.truncated = true;
            const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() || entry.name.replace(/\.md$/i, '');
            if (!query || `${name}\n${text}`.toLocaleLowerCase().includes(query)) result.notes.push({ path: name, title, modified: stat.mtimeMs });
          }
        }
      };
      await walk('', 0); result.notes.sort((a, b) => b.modified - a.modified); result.folders.sort(); return result;
    }
    if (method === 'noteSave') {
      if (path.extname(input.path).toLowerCase() !== '.md' || Buffer.byteLength(input.text) > 2_000_000) throw Error('Save a Markdown note smaller than 2 MB.');
      const target = await this.target(root, input.path, true);
      const disk = await this.read(root, input.path).catch(error => { if (missing(error)) return null; throw error; });
      if ((disk?.version ?? null) !== input.version) return { ok: false, disk };
      this.assertAccount(account);
      if (input.version === null) {
        try { await writeFile(target, input.text, { flag: 'wx', mode: 0o600 }); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { ok: false, disk: await this.read(root, input.path) }; throw error; }
      } else {
        const temp = path.join(path.dirname(target), `.lucidity-${randomUUID()}.tmp`);
        try {
          const mode = (await lstat(target)).mode & 0o777;
          await writeFile(temp, input.text, { flag: 'wx', mode });
          const current = await this.read(root, input.path).catch(error => { if (missing(error)) return null; throw error; });
          if (current?.version !== input.version) return { ok: false, disk: current };
          this.assertAccount(account); await this.target(root, input.path); await rename(temp, target);
        } finally { await unlink(temp).catch(() => {}); }
      }
      return { ok: true, file: await this.read(root, input.path) };
    }
    if (method === 'noteImport') {
      const source = await this.options.chooseImport(!!input.attachment); if (!source) return null;
      this.assertAccount(account);
      const ext = path.extname(source).toLowerCase();
      if (input.attachment ? !attachmentExtensions.has(ext) : ext !== '.md') throw Error('Choose a supported file.');
      const stat = await lstat(source); if (!stat.isFile() || stat.size > (input.attachment ? 20_000_000 : 2_000_000)) throw Error('File is too large or is not a regular file.');
      const name = input.folder ? `${input.folder}/${path.basename(source)}` : path.basename(source);
      const destination = await this.target(root, name, true);
      try { await copyFile(source, destination, constants.COPYFILE_EXCL); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw Error('A file with this name already exists. Rename the import first.'); throw error; }
      return { path: name };
    }
    if (method === 'noteExport') {
      const note = await this.read(root, input.path), destination = await this.options.chooseExport(path.basename(input.path));
      if (!destination) return false; this.assertAccount(account);
      await writeFile(destination, note.text, { mode: 0o600 }); return true;
    }
    if (method === 'noteOpenAttachment') {
      if (!attachmentExtensions.has(path.extname(input.path).toLowerCase())) throw Error('Only images, PDF and text attachments can open here.');
      const file = await this.target(root, input.path); if (!(await lstat(file)).isFile()) throw Error('Choose a file.');
      this.assertAccount(account); await this.options.openAttachment(file);
    }
  }
}
