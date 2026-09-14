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
  describe('journal retrieval with Postgres', { skip: !hasDb }, () => {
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
      const { app } = createApp();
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

    it('finds the corrected July 31 visit beyond the recent digest without extraction', async () => {
      const recent = await alice('GET', '/api/journal/days?limit=14');
      assert.ok(
        recent.body.every(
          (d: { localDate: string }) => d.localDate > '2026-07-31',
        ),
      );
      const result = await alice('GET', '/api/journal/search?q=JAQUAR');
      assert.equal(result.status, 200);
      assert.deepEqual(
        result.body.matches.map((m: { localDate: string }) => m.localDate),
        ['2026-07-31', '2026-05-20'],
      );
      assert.match(result.body.matches[0].excerpt, /Today I went to Jaquar/);
      assert.ok(result.body.matches[0].excerpt.length <= 1202);
      assert.equal(result.body.matches[0].timeZone, 'Asia/Kolkata');
      assert.equal(result.body.nextOffset, null);
      const raw = await alice('GET', '/api/journal/search?q=JackWare');
      assert.deepEqual(raw.body.matches, []);
    });

    it('keeps journal results private to the authenticated owner', async () => {
      const mine = await bob('GET', '/api/journal/search?q=Jaquar');
      assert.equal(mine.status, 200);
      assert.equal(mine.body.matches.length, 1);
      assert.match(mine.body.matches[0].excerpt, /Bob/);
      const outsider = await carol('GET', '/api/journal/search?q=Jaquar');
      assert.deepEqual(outsider.body.matches, []);
      assert.equal(
        (await bob('GET', '/api/journal/days/2026-07-31')).status,
        404,
      );
    });

    it('paginates matching captures without dropping the older event', async () => {
      const first = await alice('GET', '/api/journal/search?q=Jaquar&limit=1');
      assert.equal(first.body.matches.length, 1);
      assert.equal(first.body.nextOffset, 1);
      const next = await alice(
        'GET',
        `/api/journal/search?q=Jaquar&limit=1&offset=${first.body.nextOffset}`,
      );
      assert.equal(next.body.matches[0].localDate, '2026-05-20');
      assert.equal(next.body.nextOffset, null);
    });

    it('treats SQL wildcards and quotes as literal user input', async () => {
      const literal = await alice('GET', '/api/journal/search?q=100%25_');
      assert.equal(literal.status, 200);
      assert.equal(literal.body.matches.length, 1);
      const injection = await alice(
        'GET',
        `/api/journal/search?q=${encodeURIComponent("' OR true --")}`,
      );
      assert.equal(injection.status, 200);
      assert.deepEqual(injection.body.matches, []);
    });

    it('rejects blank queries and invalid page parameters', async () => {
      for (const query of [
        '',
        'q=%20',
        'q=Jaquar&limit=0',
        'q=Jaquar&limit=21',
        'q=Jaquar&limit=1.5',
        'q=Jaquar&offset=-1',
        'q=Jaquar&offset=nope',
      ]) {
        assert.equal(
          (await alice('GET', `/api/journal/search?${query}`)).status,
          400,
          query,
        );
      }
    });
  });
}
