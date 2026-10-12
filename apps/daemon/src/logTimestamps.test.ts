import test from 'node:test';
import assert from 'node:assert/strict';
import { stampLogs } from './logTimestamps.js';

test('every log line starts with the time it was written', () => {
  const lines: unknown[][] = [];
  const target = {
    log: (...args: unknown[]) => void lines.push(args),
    warn: (...args: unknown[]) => void lines.push(args),
    error: (...args: unknown[]) => void lines.push(args),
  };
  stampLogs(target, () => new Date('2026-10-11T16:59:22.000Z'));
  target.error('[room] socket error: 502');
  target.log('a', 'b');
  assert.deepEqual(lines, [
    ['2026-10-11T16:59:22.000Z', '[room] socket error: 502'],
    ['2026-10-11T16:59:22.000Z', 'a', 'b'],
  ]);
});
