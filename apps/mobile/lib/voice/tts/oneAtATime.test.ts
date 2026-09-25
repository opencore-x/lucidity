import test from 'node:test';
import assert from 'node:assert/strict';
import { oneAtATime } from './oneAtATime';

/** A model like executorch's hook: one pass at a time, and a "generating" flag that only clears a
 *  little after the pass returns, the way React state clears on the next render. */
function fakeModel() {
  let running = false;
  let flag = false;
  const order: string[] = [];
  const forward = async (text: string) => {
    if (running || flag) throw new Error('The model is currently generating.');
    running = true;
    flag = true;
    await new Promise((resolve) => setTimeout(resolve, 20));
    running = false;
    setTimeout(() => (flag = false), 30);
    order.push(text);
    return text.toUpperCase();
  };
  return { forward, busy: () => flag, order };
}

test('a pass started while another runs waits for it instead of being refused', async () => {
  const model = fakeModel();
  const forward = oneAtATime(model.forward, model.busy, { pollMs: 5 });
  const warmUp = forward('hi');
  const [first, second] = await Promise.all([forward('opening projects.'), forward('added milk.'), warmUp]);
  assert.equal(first, 'OPENING PROJECTS.');
  assert.equal(second, 'ADDED MILK.');
  assert.deepEqual(model.order, ['hi', 'opening projects.', 'added milk.']);
});

test('a failed pass does not stop the next one', async () => {
  const model = fakeModel();
  let calls = 0;
  const forward = oneAtATime(
    async (text: string) => {
      if (calls++ === 0) throw new Error('synth failed');
      return model.forward(text);
    },
    model.busy,
    { pollMs: 5 }
  );
  const failed = forward('first');
  const next = forward('second');
  await assert.rejects(failed, /synth failed/);
  assert.equal(await next, 'SECOND');
});

test('a flag that never clears only delays the pass', async () => {
  const forward = oneAtATime(async (text: string) => text, () => true, { pollMs: 5, maxWaitMs: 20 });
  assert.equal(await forward('still runs'), 'still runs');
});
