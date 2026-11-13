import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceTitleGenerator } from './workspaceTitle.js';

test('titles use bounded isolated evidence without tools and validate output', async () => {
  let response = '{"title":"  Repair message delivery  "}';
  const generate = workspaceTitleGenerator(async input => {
    assert.equal(input.noTools, true);
    assert.equal(input.isolateContext, true);
    assert.equal(input.effort, 'low');
    const conversation = JSON.parse(input.userPrompt).conversation;
    assert.equal(conversation.length, 6);
    assert.ok(conversation.every((entry: { text: string }) => entry.text.length === 2000));
    return { text: response };
  });
  const exchange = { prompt: '', reply: '', conversation: Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: 'a'.repeat(9000) })) };
  assert.equal(await generate(exchange), 'Repair message delivery');
  for (const title of ['', 'Worktree 42', 'a'.repeat(61), 'Two\nlines']) {
    response = JSON.stringify({ title });
    await assert.rejects(generate(exchange));
  }
});

test('unclear tasks defer naming and automatic greeting titles are rejected', async () => {
  for (const title of [null, 'Initial Greeting', 'Hello']) {
    const generate = workspaceTitleGenerator(async input => {
      assert.match(input.systemPrompt!, /If no specific task is clear/);
      return { text: JSON.stringify({ title }) };
    });
    assert.equal(await generate({ prompt: 'hi', reply: 'hello' }), null);
  }
});

test('explicit refresh uses bounded Activity and recent messages without another summary call', async () => {
  let calls = 0;
  const generate = workspaceTitleGenerator(async input => {
    calls++;
    assert.match(input.systemPrompt!, /Prefer the current task/);
    assert.equal(input.noTools, true);
    assert.equal(input.isolateContext, true);
    const context = JSON.parse(input.userPrompt);
    assert.equal(context.activity.summary.length, 700);
    assert.equal(context.conversation.length, 6);
    assert.equal(context.conversation[0].text.length, 2000);
    assert.equal(context.conversation.at(-1).text, 'Current task');
    return { text: '{"title":"Current task"}' };
  });
  assert.equal(await generate({ prompt: '', reply: '', refresh: {
    activity: { title: 'Old task', summary: 'a'.repeat(1000) },
    conversation: [...Array.from({ length: 10 }, () => ({ role: 'user', text: 'a'.repeat(9000) })), { role: 'user', text: 'Current task' }],
  } }), 'Current task');
  assert.equal(calls, 1);
});
