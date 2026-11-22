import test from 'node:test';
import assert from 'node:assert/strict';
import { journalOwner } from './owner';

const owner = '019c0085-c3da-7724-afa1-637fca415f71';
test('Journal opens offline from cached account metadata without migration or hosted content', async () => {
  for (const mode of ['server', 'migrating', 'private']) {
    assert.equal(
      await journalOwner({
        read: async () => JSON.stringify({ userId: owner, mode, migrationId: null }),
        resolve: async () => {
          throw new Error('Offline');
        },
        write: async () => {
          throw new Error('Unexpected write');
        },
      }),
      owner
    );
  }
});

test('first use resolves only identity and saves minimal routing metadata', async () => {
  for (const cached of [null, '{', '{}', '{"userId":"wrong"}']) {
    let written = '';
    assert.equal(
      await journalOwner({
        read: async () => cached,
        resolve: async () => owner,
        write: async (value) => {
          written = value;
        },
      }),
      owner
    );
    assert.deepEqual(JSON.parse(written), { userId: owner });
  }
});

test('identity lookup failure is visible and never selects a server Journal fallback', async () => {
  await assert.rejects(
    journalOwner({
      read: async () => null,
      resolve: async () => {
        throw new Error('Offline');
      },
      write: async () => {
        throw new Error('Unexpected write');
      },
    }),
    /Offline/
  );
});
