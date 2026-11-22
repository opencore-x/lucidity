import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { startAttachmentCleanup } from './cleanup.js';

const INTERVAL = 6 * 60 * 60_000;

test('cleanup runs at startup and every six hours without overlapping, and drains on stop', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const messages: string[] = [];
  let calls = 0, release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const cleanup = startAttachmentCleanup({
    attachments: { sweep: async () => { calls++; await blocked; return { abandoned: 2, caches: 1 }; } },
    videos: { sweep: async () => ({ abandoned: 0, caches: 3 }) },
    log: message => messages.push(message),
  });
  assert.equal(calls, 1, 'startup needs no new uploads');
  t.mock.timers.tick(2 * INTERVAL);
  assert.equal(calls, 1, 'a slow filesystem cannot accumulate overlapping sweeps');
  release();
  await setImmediate();
  assert.equal(messages.length, 2);
  assert.match(messages[0]!, /"abandoned":2,"caches":1/);
  t.mock.timers.tick(INTERVAL);
  assert.equal(calls, 2);
  await cleanup.stop();
  assert.equal(messages.length, 4, 'stop waits for the current sweep');
  t.mock.timers.tick(INTERVAL);
  assert.equal(calls, 2, 'stop cancels future work');
});

test('cleanup logs failures without file details, continues other caches, and retries next interval', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const messages: string[] = [];
  let calls = 0;
  const cleanup = startAttachmentCleanup({
    attachments: { sweep: async () => {
      if (++calls === 1) throw Object.assign(new Error('private/path/photo.jpg'), { code: 'EACCES' });
      return { abandoned: 1, caches: 0 };
    } },
    videos: { sweep: async () => ({ abandoned: 0, caches: 2 }) },
    log: message => messages.push(message),
  });
  await setImmediate();
  assert.match(messages[0]!, /"status":"failed","code":"EACCES"/);
  assert.match(messages[1]!, /"store":"videos","status":"completed"/);
  assert.ok(messages.every(message => !message.includes('private/path')));
  t.mock.timers.tick(INTERVAL);
  await cleanup.stop();
  assert.match(messages[2]!, /"store":"attachments","status":"completed"/);
});
