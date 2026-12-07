import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadJournalContext } from './context.js';
import type { ApiClient } from '../client.js';

test('since keeps older days out, and they are never read', async () => {
  const read: string[] = [];
  const digest = await loadJournalContext({} as ApiClient, {
    since: '2026-07-20',
    backend: {
      days: async () => [
        { localDate: '2026-07-24' },
        { localDate: '2026-05-01' },
      ],
      day: async (localDate) => {
        read.push(localDate);
        return {
          localDate,
          segments: [
            {
              capturedAt: `${localDate}T08:00:00Z`,
              transcript: `words ${localDate}`,
              correctedTranscript: null,
            },
          ],
        };
      },
    },
  });
  assert.deepEqual(read, ['2026-07-24']);
  assert.deepEqual(digest?.includedDays, ['2026-07-24']);
});
