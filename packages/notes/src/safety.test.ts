import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import {
  editNote,
  listNoteChanges,
  notePart,
  noteRevision,
  readNote,
  readNoteChange,
  undoNoteChange,
  writeNote,
} from './index.js';

function withVault(fn: (root: string, historyDir: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-notes-'));
  const historyDir = mkdtempSync(join(tmpdir(), 'lucidity-note-history-'));
  try {
    fn(root, historyDir);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(historyDir, { recursive: true, force: true });
  }
}
const content = (root: string, path = 'a.md') =>
  readFileSync(join(root, path), 'utf8');

/** Run `body` with one node:fs function wrapped, to act as another writer mid change. */
function during<K extends 'readFileSync' | 'renameSync' | 'writeFileSync'>(
  name: K,
  wrap: (real: (typeof fs)[K]) => (typeof fs)[K],
  body: () => void,
): void {
  const real = fs[name];
  fs[name] = wrap(real);
  syncBuiltinESMExports();
  try {
    body();
  } finally {
    fs[name] = real;
    syncBuiltinESMExports();
  }
}

test('a write or edit based on an old revision is rejected and changes nothing', () => {
  withVault((root, historyDir) => {
    writeNote(root, 'a.md', 'one\n');
    const seen = readNote(root, 'a.md').revision;
    assert.equal(seen, noteRevision('one\n'));
    writeFileSync(join(root, 'a.md'), 'one\nfrom another device\n');

    const stale = { expectedRevision: seen, historyDir };
    for (const attempt of [
      () => writeNote(root, 'a.md', 'mine', 'overwrite', stale),
      () => writeNote(root, 'a.md', 'mine', 'append', stale),
      () => editNote(root, 'a.md', 'one', 'two', false, stale),
    ])
      assert.throws(attempt, /changed since that revision/);
    assert.equal(content(root), 'one\nfrom another device\n');
    assert.deepEqual(listNoteChanges(root, 'a.md', historyDir), []);
    assert.deepEqual(readdirSync(root), ['a.md']);

    const current = readNote(root, 'a.md').revision;
    const written = editNote(root, 'a.md', 'one', 'two', false, {
      expectedRevision: current,
    });
    assert.equal(written.revision, readNote(root, 'a.md').revision);
    writeNote(root, 'a.md', 'chained', 'overwrite', {
      expectedRevision: written.revision,
    });
    assert.equal(content(root), 'chained');

    // Callers that pass no revision behave as before.
    writeNote(root, 'a.md', 'unguarded', 'overwrite');
    assert.equal(content(root), 'unguarded');

    rmSync(join(root, 'a.md'));
    assert.throws(
      () => writeNote(root, 'a.md', 'back', 'append', stale),
      /no longer exists/,
    );
    assert.equal(existsSync(join(root, 'a.md')), false);
  });
});

test('previous versions are saved outside the vault and restore exactly', () => {
  withVault((root, historyDir) => {
    const options = { historyDir };
    const created = writeNote(root, 'a.md', '# A\nkept', 'create', options);
    assert.equal(created.changeId, undefined);

    const overwritten = writeNote(root, 'a.md', 'gone', 'overwrite', options);
    assert.ok(overwritten.changeId);
    assert.deepEqual(readdirSync(root), ['a.md']);
    assert.equal(
      readNoteChange(root, 'a.md', historyDir, overwritten.changeId!)
        .previousContent,
      '# A\nkept',
    );

    const undone = undoNoteChange(root, 'a.md', overwritten.changeId!, options);
    assert.equal(content(root), '# A\nkept');
    // The undo is a change of its own, so it can be reversed too.
    assert.deepEqual(
      listNoteChanges(root, 'a.md', historyDir).map((c) => c.operation),
      ['undo', 'overwrite'],
    );
    undoNoteChange(root, 'a.md', undone.changeId!, options);
    assert.equal(content(root), 'gone');

    assert.throws(
      () => undoNoteChange(root, 'a.md', '../../outside', options),
      /no saved change/,
    );
  });
});

test('undo keeps edits made after the change it reverses', () => {
  withVault((root, historyDir) => {
    const options = { historyDir };

    // Appending to a note with no trailing newline, then typing below it.
    writeNote(root, 'a.md', '# Log\nfirst');
    const appended = writeNote(root, 'a.md', 'agent line', 'append', options);
    writeFileSync(join(root, 'a.md'), content(root) + '\nmy later line');
    undoNoteChange(root, 'a.md', appended.changeId!, options);
    assert.equal(content(root), '# Log\nfirst\nmy later line');

    // Every replaced occurrence goes back, and the other lines keep their edits.
    writeNote(root, 'b.md', 'cat\nmiddle\ncat\nend\n');
    const edited = editNote(root, 'b.md', 'cat', 'dog', true, options);
    writeFileSync(join(root, 'b.md'), 'dog\nmiddle, edited\ndog\nend\nmore\n');
    undoNoteChange(root, 'b.md', edited.changeId!, options);
    assert.equal(
      content(root, 'b.md'),
      'cat\nmiddle, edited\ncat\nend\nmore\n',
    );

    // Undoing twice finds nothing left to do.
    writeNote(root, 'twice.md', 'x\ny\n');
    const once = editNote(root, 'twice.md', 'x', 'z', false, options);
    undoNoteChange(root, 'twice.md', once.changeId!, options);
    const again = undoNoteChange(root, 'twice.md', once.changeId!, options);
    assert.equal(again.changeId, undefined);
    assert.equal(content(root, 'twice.md'), 'x\ny\n');

    // An older tool change can be reversed underneath a newer one.
    writeNote(root, 'c.md', 'a\nb\nc\nd\ne');
    const first = editNote(root, 'c.md', 'a', 'A', false, options);
    editNote(root, 'c.md', 'e', 'E', false, options);
    undoNoteChange(root, 'c.md', first.changeId!, options);
    assert.equal(content(root, 'c.md'), 'a\nb\nc\nd\nE');
  });
});

test('undo refuses rather than dropping a later edit to the same lines', () => {
  withVault((root, historyDir) => {
    const options = { historyDir };
    writeNote(root, 'a.md', 'title\nprice: 10\n');
    const edited = editNote(root, 'a.md', '10', '20', false, options);
    writeFileSync(join(root, 'a.md'), 'title\nprice: 25, confirmed\n');

    assert.throws(
      () => undoNoteChange(root, 'a.md', edited.changeId!, options),
      /was not undone/,
    );
    assert.equal(content(root), 'title\nprice: 25, confirmed\n');

    rmSync(join(root, 'a.md'));
    assert.throws(
      () => undoNoteChange(root, 'a.md', edited.changeId!, options),
      /note not found/,
    );
    assert.equal(
      readNoteChange(root, 'a.md', historyDir, edited.changeId!)
        .previousContent,
      'title\nprice: 10\n',
    );
  });
});

test('history is capped per note', () => {
  withVault((root, historyDir) => {
    writeNote(root, 'a.md', '0');
    for (let i = 1; i <= 23; i++)
      writeNote(root, 'a.md', String(i), 'overwrite', { historyDir });
    const changes = listNoteChanges(root, 'a.md', historyDir);
    assert.equal(changes.length, 20);
    assert.equal(
      readNoteChange(root, 'a.md', historyDir, changes[0]!.id).previousContent,
      '22',
    );
  });
});

// Blocks inside its own write, still holding the lock, until it is killed.
const HOLDER = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const [vault, root, historyDir] = process.argv.slice(2);
const { writeNote } = await import(vault);
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (String(to).endsWith('a.md')) {
    fs.writeSync(1, 'holding');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
  rename(from, to);
};
syncBuiltinESMExports();
writeNote(root, 'a.md', 'from the holder', 'overwrite', { historyDir });
`;

test('a running writer is never taken over, and a crashed one blocks nobody', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-notes-'));
  const historyDir = mkdtempSync(join(tmpdir(), 'lucidity-note-history-'));
  const scripts = mkdtempSync(join(tmpdir(), 'lucidity-holder-'));
  const script = join(scripts, 'holder.mjs');
  writeFileSync(script, HOLDER);
  writeNote(root, 'a.md', 'one');
  const holder = spawn(
    process.execPath,
    [
      '--import',
      import.meta.resolve('tsx'),
      script,
      new URL('./vault.ts', import.meta.url).href,
      root,
      historyDir,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const gone = once(holder, 'exit');
  const write = () =>
    writeNote(root, 'a.md', 'two', 'overwrite', { historyDir });
  const age = (when: Date) => {
    for (const name of readdirSync(historyDir, { recursive: true }))
      utimesSync(join(historyDir, String(name)), when, when);
  };
  try {
    await once(holder.stdout, 'data');
    // However long it has held on, it is still writing.
    age(new Date(Date.now() - 60 * 60_000));
    assert.throws(write, /in progress/);
    assert.equal(content(root), 'one');

    age(new Date());
    holder.kill('SIGKILL');
    await gone;
    write();
    assert.equal(content(root), 'two');
  } finally {
    holder.kill('SIGKILL');
    await gone;
    for (const dir of [root, historyDir, scripts])
      rmSync(dir, { recursive: true, force: true });
  }
});

test('a note that is not UTF-8 is left byte for byte', () => {
  withVault((root, historyDir) => {
    const bytes = Buffer.from([0x68, 0x69, 0xff, 0xfe]);
    writeFileSync(join(root, 'a.md'), bytes);
    assert.throws(
      () => writeNote(root, 'a.md', 'x', 'append', { historyDir }),
      /not valid UTF-8/,
    );
    assert.deepEqual(readFileSync(join(root, 'a.md')), bytes);
  });
});

test('notePart reads a heading section or a line range', () => {
  const note = [
    '---',
    '# not a heading',
    '---',
    '# Trip',
    'intro',
    '## Flights ##',
    '```sh',
    '# a comment, not a heading',
    '```',
    '### Return',
    'late',
    '## Hotel',
    'two nights',
    '',
  ].join('\n');

  const flights = notePart(note, { heading: 'flights' });
  assert.equal(
    flights.content,
    '## Flights ##\n```sh\n# a comment, not a heading\n```\n### Return\nlate\n',
  );
  assert.deepEqual(
    [flights.startLine, flights.endLine, flights.totalLines, flights.heading],
    [6, 11, 13, 'Flights'],
  );
  assert.equal(
    notePart(note, { heading: '## Hotel' }).content,
    '## Hotel\ntwo nights\n',
  );
  assert.equal(
    notePart(note, { startLine: 4, endLine: 5 }).content,
    '# Trip\nintro\n',
  );
  assert.equal(
    notePart(note, { startLine: 13, endLine: 99 }).content,
    'two nights\n',
  );
  assert.equal(notePart('a\r\nb\r\n', { startLine: 2 }).content, 'b\r\n');

  assert.throws(() => notePart(note, { heading: '# Flights' }), /not found/);
  assert.throws(
    () => notePart(note, { heading: 'not a heading' }),
    /## Flights/,
  );
  assert.throws(
    () => notePart('## A\n1\n## A\n2', { heading: 'A' }),
    /2 times, at lines 1, 3/,
  );
  assert.throws(
    () => notePart(note, { heading: 'Hotel', startLine: 1 }),
    /not both/,
  );
  assert.throws(() => notePart(note, { startLine: 40 }), /past the end/);
  assert.throws(
    () => notePart(note, { startLine: 5, endLine: 4 }),
    /before startLine/,
  );
});

const probe = mkdtempSync(join(tmpdir(), 'lucidity-spelling-'));
writeFileSync(join(probe, 'a'), '');
const manySpellings = existsSync(join(probe, 'A'));
rmSync(probe, { recursive: true, force: true });

test('two spellings of one note are one writer at a time', { skip: !manySpellings }, () => {
  withVault((root, historyDir) => {
    writeNote(root, 'Inbox/Log.md', 'start\n');
    let second: unknown;
    during(
      'renameSync',
      (rename) => (from, to) => {
        if (String(to).endsWith('.md') && second === undefined) {
          second = null;
          try {
            writeNote(root, 'inbox/log.md', 'second\n', 'append', {
              historyDir,
            });
          } catch (error) {
            second = error;
          }
        }
        rename(from, to);
      },
      () =>
        writeNote(root, 'Inbox/Log.md', 'first\n', 'append', { historyDir }),
    );
    assert.match(String(second), /in progress/);
    assert.equal(content(root, 'Inbox/Log.md'), 'start\nfirst\n');
  });
});

test('a save from outside while history is being kept is not overwritten', () => {
  withVault((root, historyDir) => {
    writeNote(root, 'a.md', 'one');
    during(
      'writeFileSync',
      (write) => (path, data, options) => {
        if (String(path).endsWith('.json.tmp'))
          write(join(root, 'a.md'), 'saved by an editor');
        write(path, data, options);
      },
      () =>
        assert.throws(
          () => writeNote(root, 'a.md', 'two', 'overwrite', { historyDir }),
          /changed while writing/,
        ),
    );
    assert.equal(content(root), 'saved by an editor');
    assert.deepEqual(listNoteChanges(root, 'a.md', historyDir), []);
  });
});

test(
  'history and undo follow a note however its path is spelled',
  { skip: !manySpellings },
  () => {
    withVault((root, historyDir) => {
      const options = { historyDir };
      const path = 'Inbox/Caf\u00e9.md';
      writeNote(root, path, 'one');
      const written = writeNote(root, path, 'two', 'overwrite', options);

      // Lower case, a decomposed accent, and the vault itself in capitals.
      const spelled = 'inbox/cafe\u0301.md';
      const shouted = join(dirname(root), basename(root).toUpperCase());
      for (const vault of [root, shouted])
        assert.deepEqual(
          listNoteChanges(vault, spelled, historyDir).map((c) => c.id),
          [written.changeId],
        );
      assert.equal(
        readNoteChange(root, spelled, historyDir, written.changeId!)
          .previousContent,
        'one',
      );
      undoNoteChange(shouted, spelled, written.changeId!, options);
      assert.equal(content(root, path), 'one');
      assert.equal(listNoteChanges(root, path, historyDir).length, 2);
    });
  },
);

test('a saved change belonging to another file is not offered for this one', () => {
  withVault((root, historyDir) => {
    writeNote(root, 'a.md', 'one');
    writeNote(root, 'other.md', 'not the same file');
    const written = writeNote(root, 'a.md', 'two', 'overwrite', { historyDir });
    // What a case sensitive disk produces: two files whose names fold together.
    const [vault] = readdirSync(historyDir).filter((n) => !n.startsWith('.'));
    const [note] = readdirSync(join(historyDir, vault!));
    const record = join(historyDir, vault!, note!, `${written.changeId}.json`);
    writeFileSync(
      record,
      JSON.stringify({
        ...JSON.parse(readFileSync(record, 'utf8')),
        path: 'other.md',
      }),
    );

    assert.deepEqual(listNoteChanges(root, 'a.md', historyDir), []);
    assert.throws(
      () => undoNoteChange(root, 'a.md', written.changeId!, { historyDir }),
      /no saved change/,
    );
    assert.equal(content(root), 'two');
  });
});

test('a new note is written when its history folder cannot be created', () => {
  withVault((root, historyDir) => {
    writeFileSync(join(historyDir, 'in-the-way'), '');
    const options = { historyDir: join(historyDir, 'in-the-way', 'history') };

    writeNote(root, 'a.md', 'one', 'create', options);
    writeNote(root, 'sub/b.md', 'two', 'append', options);
    assert.equal(content(root), 'one');
    assert.equal(content(root, 'sub/b.md'), 'two');

    // An existing note would change with nothing to undo it.
    for (const attempt of [
      () => writeNote(root, 'a.md', 'x', 'overwrite', options),
      () => writeNote(root, 'a.md', 'x', 'append', options),
      () => editNote(root, 'a.md', 'one', 'x', false, options),
    ])
      assert.throws(attempt, /could not save a previous version/);
    assert.equal(content(root), 'one');
    assert.throws(
      () => editNote(root, 'missing.md', 'a', 'b', false, options),
      /note not found/,
    );
  });
});

test('a new note never replaces one that appears while it is being written', () => {
  withVault((root, historyDir) => {
    const target = join(root, 'a.md');
    let misses = 0;
    during(
      'readFileSync',
      (read) =>
        ((path: string, options: BufferEncoding) => {
          try {
            return read(path, options);
          } catch (error) {
            // The second miss is the last look before the file is published.
            if (path === target && ++misses === 2)
              writeFileSync(target, 'theirs');
            throw error;
          }
        }) as typeof read,
      () =>
        assert.throws(
          () => writeNote(root, 'a.md', 'mine', 'create', { historyDir }),
          /changed while writing/,
        ),
    );
    assert.equal(content(root), 'theirs');
    assert.deepEqual(readdirSync(root), ['a.md']);
  });
});
