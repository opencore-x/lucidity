import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import {
  hasDb,
  setTestEnv,
  resetDatabase,
  as,
  ALICE,
  BOB,
  CAROL,
} from './harness.js';

/** Shares the DB suite process so schema resets cannot race. */
export function registerJournalSearchTests() {
  describe('retired journal retrieval with Postgres', { skip: !hasDb }, () => {
    let app: ReturnType<typeof import('../app.js')['createApp']>['app'];
    let alice: ReturnType<typeof as>;
    let bob: ReturnType<typeof as>;
    let carol: ReturnType<typeof as>;

    before(async () => {
      setTestEnv();
      const { db } = await import('../lib/db.js');
      await resetDatabase(
        db as unknown as { execute: (q: string) => Promise<unknown> },
      );
      const { createApp } = await import('../app.js');
      ({ app } = createApp());
      alice = as(app, ALICE);
      bob = as(app, BOB);
      carol = as(app, CAROL);
      const { journalDays, journalSegments } = await import('@lucidity/db');
      const capture = async (
        userId: string,
        localDate: string,
        transcript: string,
        correctedTranscript?: string,
      ) => {
        const dayId = uuidv7();
        await db
          .insert(journalDays)
          .values({ id: dayId, userId, localDate, timeZone: 'Asia/Kolkata' });
        await db.insert(journalSegments).values({
          id: uuidv7(),
          dayId,
          userId,
          transcript,
          correctedTranscript,
          // Intentionally a different UTC calendar date: answers must use localDate.
          capturedAt: new Date(`${localDate}T00:30:00+05:30`),
        });
      };
      await capture(
        ALICE.id,
        '2026-07-31',
        'Today I went to JackWare.',
        `${'Earlier that day. '.repeat(200)}Today I went to Jaquar and met the team.`,
      );
      await capture(
        ALICE.id,
        '2026-05-20',
        'Called Jaquar to arrange a visit.',
      );
      await capture(
        ALICE.id,
        '2026-05-19',
        'Discussed a literal 100%_ discount.',
      );
      for (let n = 1; n <= 20; n++) {
        await capture(
          ALICE.id,
          `2026-08-${String(n).padStart(2, '0')}`,
          'Worked on the release.',
        );
      }
      await capture(BOB.id, '2026-08-31', 'Jaquar private meeting with Bob.');
    });

    const retired = {
      error: 'Journal uses your personal vault. Open it on a connected Apple device.',
      code: 'JOURNAL_PERSONAL_VAULT',
    };

    it('does not reveal retained captures to their owner, another owner or an outsider', async () => {
      for (const request of [alice, bob, carol]) {
        for (const path of ['/days?limit=14', '/days/2026-07-31', '/search?q=Jaquar', '/search?q=JackWare']) {
          const result = await request('GET', '/api/journal' + path);
          assert.equal(result.status, 410, path);
          assert.deepEqual(result.body, retired);
        }
      }
    });

    it('cannot reopen retired search through pagination, wildcards or malformed queries', async () => {
      for (const query of [
        'q=Jaquar&limit=1&offset=1', 'q=100%25_',
        `q=${encodeURIComponent("' OR true --")}`, '', 'q=%20',
        'q=Jaquar&limit=0', 'q=Jaquar&limit=21', 'q=Jaquar&limit=1.5',
        'q=Jaquar&offset=-1', 'q=Jaquar&offset=nope',
      ]) {
        const result = await alice('GET', `/api/journal/search?${query}`);
        assert.equal(result.status, 410, query);
        assert.deepEqual(result.body, retired);
      }
    });

    it('still requires authentication for retired history routes', async () => {
      for (const path of ['/days', '/days/2026-07-31', '/search?q=Jaquar']) {
        const result = await app.request('/api/journal' + path);
        assert.equal(result.status, 401, path);
      }
    });

    it('preserves hosted originals when a client attempts to read retired history', async () => {
      const { db } = await import('../lib/db.js');
      const { journalSegments } = await import('@lucidity/db');
      const before = await db.select().from(journalSegments).orderBy(journalSegments.id);
      assert.equal(before.length, 24);
      await alice('GET', '/api/journal/search?q=Jaquar');
      await bob('GET', '/api/journal/days');
      const after = await db.select().from(journalSegments).orderBy(journalSegments.id);
      assert.deepEqual(after, before);
    });
  });
}
