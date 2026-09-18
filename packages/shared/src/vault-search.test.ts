import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  LocalSearchIndex,
  findLiteralRange,
  type IndexedDocument,
} from './vault-search.js';

function setup() {
  const sql = new DatabaseSync(':memory:');
  const index = new LocalSearchIndex({
    exec: async (query) => sql.exec(query),
    run: async (query, params) => sql.prepare(query).run(...params),
    all: async <T>(query: string, params: (string | number | null)[]) =>
      sql.prepare(query).all(...params) as T[],
  });
  return { index, sql };
}
const note = (
  id: string,
  body: string,
  extra: Partial<IndexedDocument> = {},
): IndexedDocument => ({
  id,
  path: id + '.md',
  kind: 'note',
  title: id,
  body,
  revision: 'r1',
  fingerprint: 'f1',
  modifiedAt: 1,
  ...extra,
});

test('real SQLite: finds body-only, punctuation, Unicode and short literal queries with source anchors', async () => {
  const { index, sql } = setup();
  try {
    await index.put(
      'alice',
      note(
        'Travel',
        '# Travel\n\nReserve the Higashiyama hotel.\nCost: 50%_off "today". Καλημέρα 東京 İSTANBUL',
      ),
    );
    for (const query of [
      'higashiyama',
      '50%_off',
      '"today"',
      '東京',
      'ΚΑΛΗΜΈΡΑ',
      'i̇stanbul',
    ]) {
      const hits = await index.search('alice', 'note', query);
      assert.equal(hits.length, 1, query);
      assert.equal(
        hits[0]!.body
          .slice(hits[0]!.match.start, hits[0]!.match.end)
          .toLowerCase(),
        query.toLowerCase(),
      );
    }
    assert.equal(
      (await index.search('alice', 'note', 'higashiyama'))[0]!.match.line,
      3,
    );
    assert.equal((await index.search('alice', 'note', 'absent')).length, 0);
  } finally {
    sql.close();
  }
});

test('account/kind isolation, replacements, renames and deletion update the FTS index', async () => {
  const { index, sql } = setup();
  try {
    await Promise.all([
      index.put('alice', note('A', 'private sentinel')),
      index.put('bob', note('B', 'private sentinel')),
      index.put('alice', note('C', 'private sentinel', { kind: 'journal' })),
    ]);
    assert.deepEqual(
      (await index.search('alice', 'note', 'sentinel')).map((x) => x.id),
      ['A'],
    );
    await index.put(
      'alice',
      note('A', 'replacement', {
        path: 'Renamed.md',
        revision: 'r2',
        fingerprint: 'f2',
      }),
    );
    assert.equal((await index.search('alice', 'note', 'sentinel')).length, 0);
    assert.equal(
      (await index.search('alice', 'note', 'replacement'))[0]!.path,
      'Renamed.md',
    );
    await index.remove('alice', 'note', 'A');
    assert.equal(
      (await index.search('alice', 'note', 'replacement')).length,
      0,
    );
    assert.equal((await index.search('bob', 'note', 'sentinel')).length, 1);
    await index.clear();
    assert.equal((await index.search('bob', 'note', 'sentinel')).length, 0);
  } finally {
    sql.close();
  }
});

test('title matches rank first and query syntax is literal, not executable FTS', async () => {
  const { index, sql } = setup();
  try {
    await index.put('a', note('Z', 'Kyoto', { modifiedAt: 10 }));
    await index.put('a', note('Kyoto', 'Plan'));
    assert.equal((await index.search('a', 'note', 'Kyoto'))[0]!.title, 'Kyoto');
    assert.equal((await index.search('a', 'note', 'Kyoto OR Plan')).length, 0);
    assert.equal(
      (await index.search('a', 'note', '"; DROP TABLE vault_search_v1; --'))
        .length,
      0,
    );
    assert.equal((await index.inventory('a', 'note')).length, 2);
  } finally {
    sql.close();
  }
});

test('lowercase expansion and surrogate pairs preserve original selection offsets', () => {
  const text = '😀 İSTANBUL hotel';
  const range = findLiteralRange(text, 'hotel')!;
  assert.equal(text.slice(range.start, range.end), 'hotel');
  assert.equal(findLiteralRange(text, 'missing'), null);
});
