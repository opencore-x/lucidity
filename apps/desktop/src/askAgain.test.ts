import test from 'node:test';
import assert from 'node:assert/strict';
import { askAgain } from './askAgain.js';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test('asks again while silent, takes the first answer and stops the other attempts', async () => {
  const attempts: AbortSignal[] = [];
  const answer = await askAgain(signal => {
    attempts.push(signal);
    return attempts.length < 3 ? new Promise<string>(() => {}) : Promise.resolve('third');
  }, 5, new AbortController().signal);
  assert.equal(answer, 'third');
  assert.ok(attempts.every(signal => signal.aborted));
  await wait(20);
  assert.equal(attempts.length, 3);
});

test('a failure or an abort ends it without another attempt', async () => {
  let attempts = 0;
  await assert.rejects(askAgain(async () => { attempts++; throw new Error('refused'); }, 5, new AbortController().signal), /refused/);
  const stop = new AbortController();
  const asking = askAgain(() => { attempts++; return new Promise<never>(() => {}); }, 1000, stop.signal);
  stop.abort(new Error('superseded'));
  await assert.rejects(asking, /superseded/);
  await assert.rejects(askAgain(async () => { attempts++; }, 5, stop.signal), /superseded/);
  await wait(20);
  assert.equal(attempts, 2);
});
