import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceTitleGenerator } from './workspaceTitle.js';

test('titles use bounded isolated evidence without tools and validate output', async () => {
  let response = '{"title":"  Repair message delivery  "}';
  const generate = workspaceTitleGenerator(async input => {
    assert.equal(input.noTools, true);
    assert.equal(input.isolateContext, true);
    assert.equal(input.effort, 'low');
    assert.equal(JSON.parse(input.userPrompt).prompt.length, 6000);
    assert.equal(JSON.parse(input.userPrompt).reply.length, 6000);
    return { text: response };
  });
  const exchange = { prompt: 'a'.repeat(9000), reply: 'b'.repeat(9000) };
  assert.equal(await generate(exchange), 'Repair message delivery');
  for (const title of ['', 'Worktree 42', 'a'.repeat(61), 'Two\nlines']) {
    response = JSON.stringify({ title });
    await assert.rejects(generate(exchange));
  }
});
