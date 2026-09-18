import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Tests run on Node 22; the application's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { LocalSearchIndex } from '@lucidity/shared';
import { NotesSearchController } from './notes-controller';
import type { NotesBackend, VaultFile } from '../notes/types';

function fixture() {
  const sql = new DatabaseSync(':memory:');
  const index = new LocalSearchIndex({
    exec: async (query) => sql.exec(query),
    run: async (query, params) => sql.prepare(query).run(...params),
    all: async <T>(query: string, params: (string | number | null)[]) =>
      sql.prepare(query).all(...params) as T[],
  });
  let scope = 'alice';
  const files: VaultFile[] = [
    { path: 'Trip.md', title: 'Trip', kind: 'note', modifiedAt: 1, downloaded: true },
  ];
  const contents = new Map([['Trip.md', 'A private Kyoto reservation']]);
  const reads: string[] = [];
  const downloads: string[][] = [];
  let changed: ((reason: 'account' | 'files') => void) | undefined;
  const backend: NotesBackend = {
    scope: async () => scope,
    listFiles: async () => files.map((file) => ({ ...file })),
    list: async () => files,
    read: async (path) => {
      reads.push(path);
      const content = contents.get(path);
      if (content === undefined) throw Error('missing');
      return {
        path,
        title: path,
        content,
        body: content,
        frontmatter: {},
        modifiedAt: 1,
        revision: scope + ':' + content,
      };
    },
    requestDownloads: async (paths) => {
      downloads.push(paths);
    },
    subscribe: (listener) => {
      changed = listener;
      return () => {
        changed = undefined;
      };
    },
    write: async () => {
      throw Error('search must not write');
    },
    edit: async () => {
      throw Error('search must not edit');
    },
    remove: async () => {
      throw Error('search must not delete');
    },
    search: async () => {
      throw Error('scanner must not be used');
    },
  };
  const controller = new NotesSearchController(backend, async () => index);
  return {
    sql,
    index,
    controller,
    backend,
    files,
    contents,
    reads,
    downloads,
    account(value: string) {
      scope = value;
      changed?.('account');
    },
  };
}

test('indexes body once, refreshes external edits, and removes renamed/deleted hits', async () => {
  const f = fixture();
  try {
    await f.controller.refresh();
    assert.equal((await f.controller.search('Kyoto'))[0]?.path, 'Trip.md');
    assert.match((await f.controller.search('Kyoto'))[0]!.searchMatch!.excerpt, /Kyoto/);
    await f.controller.refresh();
    assert.equal(f.reads.length, 1, 'unchanged files do not reread their bodies');
    f.contents.set('Trip.md', 'Changed destination Osaka');
    f.files[0]!.modifiedAt = 2;
    await f.controller.refresh();
    assert.equal((await f.controller.search('Kyoto')).length, 0);
    assert.equal((await f.controller.search('Osaka')).length, 1);
    f.files.length = 0;
    await f.controller.refresh();
    assert.equal((await f.controller.search('Osaka')).length, 0);
  } finally {
    f.sql.close();
  }
});

test('cloud-only Markdown hydrates in bounded batches; attachments are never read', async () => {
  const f = fixture();
  try {
    f.files.push(
      ...Array.from(
        { length: 15 },
        (_, i): VaultFile => ({
          path: `Cloud${i}.md`,
          title: 'Cloud',
          kind: 'note',
          modifiedAt: 1,
          downloaded: false,
        })
      ),
      { path: 'Ticket.pdf', title: 'Ticket', kind: 'document', modifiedAt: 1 }
    );
    await f.controller.refresh();
    assert.equal(f.controller.getSnapshot().pending, 15);
    assert.deepEqual(f.reads, ['Trip.md']);
    assert.equal(f.downloads[0]!.length, 8);
    await f.controller.refresh();
    assert.equal(f.downloads.length, 1, 'do not keep enqueueing unavailable files');
    assert.equal((await f.controller.search('Ticket'))[0]?.path, 'Ticket.pdf');
  } finally {
    f.sql.close();
  }
});

test('stalled cloud downloads rotate fairly and managed Journal files never enter Notes', async (t) => {
  const f = fixture();
  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  try {
    f.files.push(
      ...Array.from(
        { length: 15 },
        (_, i): VaultFile => ({
          path: `Cloud${i}.md`,
          title: 'Cloud',
          kind: 'note',
          modifiedAt: 1,
          downloaded: false,
        })
      ),
      {
        path: './journal/records/private.md',
        title: 'Private',
        kind: 'note',
        modifiedAt: 1,
        downloaded: true,
      }
    );
    await f.controller.refresh();
    const first = new Set(f.downloads[0]);
    now += 30_001;
    await f.controller.refresh();
    assert.equal(
      f.downloads[1]!.filter((path) => !first.has(path)).length,
      7,
      'Unrequested files get a turn before stalled retries'
    );
    assert.ok(f.downloads.every((batch) => batch.length <= 8));
    assert.deepEqual(f.reads, ['Trip.md']);
    assert.equal((await f.controller.search('private.md')).length, 0);
  } finally {
    f.sql.close();
  }
});

test('account changes during reads cannot publish the old account or search its index', async () => {
  const f = fixture();
  const unsubscribe = f.controller.subscribe(() => {});
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const original = f.backend.read;
  f.backend.read = async (path) => {
    const note = await original(path);
    entered();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return note;
  };
  try {
    const running = f.controller.refresh();
    await started;
    f.account('bob');
    f.files.length = 0;
    release();
    await running;
    await f.controller.refresh();
    assert.equal((await f.controller.search('Kyoto')).length, 0);
    assert.equal((await f.index.search('alice', 'note', 'Kyoto')).length, 0);
  } finally {
    unsubscribe();
    f.sql.close();
  }
});

test('failed discovery is not treated as an empty vault or a successful complete search', async () => {
  const f = fixture();
  try {
    await f.controller.refresh();
    f.backend.listFiles = async () => {
      throw Error('provider unavailable');
    };
    await f.controller.refresh();
    assert.match(f.controller.getSnapshot().error!, /could not open/);
    assert.equal((await f.controller.search('Kyoto')).length, 0);
    assert.equal(
      (await f.index.inventory('alice', 'note')).length,
      1,
      'no destructive reconciliation from failed listing'
    );
  } finally {
    f.sql.close();
  }
});
