import { promises as fs, constants } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, dirname, resolve, relative, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import {
  JournalVault,
  JournalVaultError,
  LocalSearchIndex,
  type JournalFiles,
} from '@lucidity/shared';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
/** Node adapter for the user's connected folder. Never reads Journal through HTTP. */
export async function openNodeJournalVault(
  rootPath: string,
  owner: string,
  options: { uuid?: () => string; cacheRoot?: string } = {},
) {
  const root = await fs.realpath(resolve(rootPath));
  const identity = await fs.stat(root);
  const scope = hash(JSON.stringify([root, identity.dev, identity.ino]));
  const currentScope = async () => {
    const now = await fs.stat(root);
    if (now.dev !== identity.dev || now.ino !== identity.ino)
      throw new JournalVaultError(
        'changed',
        'The connected Journal folder changed. Reconnect the vault.',
      );
    return scope;
  };
  const resolveFile = async (path: string, creating = false) => {
    const target = resolve(root, path),
      rel = relative(root, target);
    if (
      isAbsolute(path) ||
      rel.startsWith('..') ||
      isAbsolute(rel) ||
      !rel.endsWith('.md')
    )
      throw new JournalVaultError('invalid', 'Invalid Journal record path.');
    let parent = root;
    const parts = rel.split('/');
    for (const part of parts.slice(0, -1)) {
      parent = join(parent, part);
      if (creating)
        await fs.mkdir(parent).catch((error) => {
          if (error.code !== 'EEXIST') throw error;
        });
      const stat = await fs.lstat(parent);
      if (!stat.isDirectory() || stat.isSymbolicLink())
        throw new JournalVaultError(
          'invalid',
          'Journal does not follow linked directories.',
        );
    }
    await currentScope();
    return target;
  };
  const files: JournalFiles = {
    scope: currentScope,
    hash: async (text) => hash(text),
    uuid:
      options.uuid ??
      (() => {
        throw new Error('This Journal reader does not create records.');
      }),
    list: async () => {
      const found: Awaited<ReturnType<JournalFiles['list']>> = [];
      const walk = async (directory: string) => {
        let entries;
        try {
          entries = await fs.readdir(directory, { withFileTypes: true });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
          throw error;
        }
        for (const entry of entries) {
          const path = join(directory, entry.name);
          if (entry.isSymbolicLink())
            throw new JournalVaultError(
              'invalid',
              'Journal does not follow linked files.',
            );
          if (entry.name.startsWith('.')) {
            if (entry.name.endsWith('.md.icloud'))
              found.push({
                path: relative(root, join(directory, entry.name.slice(1, -7))),
                fingerprint: 'cloud-placeholder',
                downloaded: false,
              });
            continue;
          }
          if (entry.isDirectory()) await walk(path);
          else if (entry.isFile() && entry.name.endsWith('.md')) {
            const stat = await fs.stat(path);
            found.push({
              path: relative(root, path),
              fingerprint: `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`,
              downloaded: true,
            });
          }
        }
      };
      // Validate the starting ancestors too; readdir follows a symlink passed
      // as its directory even when child entries themselves are checked.
      await currentScope();
      try {
        await resolveFile(`Journal/Records/${owner}/probe.md`);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return found;
        throw error;
      }
      await walk(join(root, 'Journal', 'Records', owner));
      await currentScope();
      return found;
    },
    read: async (path) => {
      const file = await fs.open(
        await resolveFile(path),
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        const body = await file.readFile('utf8');
        await currentScope();
        return body;
      } finally {
        await file.close();
      }
    },
    create: async (path, content) => {
      const target = await resolveFile(path, true);
      const temporary = join(dirname(target), `.${randomUUID()}.tmp`);
      const file = await fs.open(temporary, 'wx', 0o600);
      try {
        await file.writeFile(content, 'utf8');
        await file.sync();
        await file.close();
        await currentScope();
        // Hard-link publication is atomic and cannot replace a racing writer.
        await fs.link(temporary, target);
        const directory = await fs.open(dirname(target), constants.O_RDONLY);
        try {
          await directory.sync();
        } finally {
          await directory.close();
        }
      } finally {
        await file.close().catch(() => {});
        await fs.unlink(temporary).catch(() => {});
      }
    },
    remove: async (path, expected) => {
      const target = await resolveFile(path);
      if ((await files.read(path)) !== expected)
        throw new JournalVaultError(
          'changed',
          'The Journal file changed before deletion.',
        );
      await currentScope();
      await fs.unlink(target);
    },
  };
  let index: LocalSearchIndex | undefined;
  const getIndex = async () => {
    if (index) return index;
    // Node 22's SQLite is local-only. Its files never live in the synchronized folder.
    // @ts-expect-error Node 22 runtime API; this repository's Node type baseline is 20.
    const { DatabaseSync } = await import('node:sqlite');
    const cache =
      options.cacheRoot ??
      process.env.LUCIDITY_JOURNAL_CACHE_DIR ??
      (process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Caches', 'Lucidity', 'Journal')
        : join(homedir(), '.cache', 'lucidity', 'journal'));
    const resolvedCache = resolve(cache);
    if (resolvedCache === root || resolvedCache.startsWith(root + '/'))
      throw new Error('Journal index must be outside the synchronized vault.');
    await fs.mkdir(cache, { recursive: true, mode: 0o700 });
    const realCache = await fs.realpath(cache);
    if (realCache === root || realCache.startsWith(root + '/'))
      throw new Error('Journal index must be outside the synchronized vault.');
    const db = new DatabaseSync(join(cache, hash(scope + owner) + '.sqlite'));
    index = new LocalSearchIndex({
      exec: async (sql) => {
        db.exec(sql);
      },
      run: async (sql, params) => db.prepare(sql).run(...params),
      all: async <T>(sql: string, params: (string | number | null)[]) =>
        db.prepare(sql).all(...params) as T[],
    });
    return index;
  };
  return new JournalVault(owner, files, getIndex);
}
