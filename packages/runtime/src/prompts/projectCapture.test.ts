import test from 'node:test';
import assert from 'node:assert/strict';
import { createLucidHarness } from '../harness/index.js';
import type { ExecutorRunInput, AgentExecutor } from '../executor/types.js';
import { parseProjectPlanningResult } from './projectCapture.js';

const context = {
  capturedAt: '2026-09-24T09:29:00.000Z',
  timeZone: 'Asia/Kolkata',
  organizationId: null,
  organizations: [],
};
const result = {
  status: 'ready',
  plan: {
    name: 'vacation',
    description: 'Goa, departing 1 December 2026.',
    organizationId: null,
    tasks: [],
  },
};
test('project interpretation cannot inherit chat tools, workspace access, memory, or resume', async () => {
  let sent: ExecutorRunInput | undefined;
  const executor: AgentExecutor = {
    name: 'test',
    async run(input) {
      sent = input;
      return { text: JSON.stringify(result), sessionId: 'never-resume-this' };
    },
  };
  const harness = createLucidHarness({
    executor,
    persona: 'Private persona',
    mcp: { configPath: '/private-mcp.json' },
    agent: { permissionMode: 'auto', cwd: '/private' },
  });
  const events = [];
  for await (const event of harness.askStream({
    user: { name: 'User' },
    prompt: 'Create vacation for Goa',
    projectPlan: context,
    resume: 'prior-chat',
    memory: 'Private memory',
  }))
    events.push(event);
  assert.deepEqual(
    events.map((event) => event.type),
    ['delta', 'done'],
  );
  assert.equal(sent?.mcp, undefined);
  assert.equal(sent?.permissionMode, undefined);
  assert.equal(sent?.cwd, undefined);
  assert.equal(sent?.resume, undefined);
  assert.equal(sent?.noTools, true);
  assert.doesNotMatch(sent!.systemPrompt!, /Private memory|Private persona/);
  assert.equal(JSON.parse(sent!.userPrompt).capturedAt, context.capturedAt);
  const last = events.at(-1);
  assert.equal(last?.type === 'done' && last.sessionId, undefined);
});
test('invalid/foreign model results do not become projects, while clarification is retained', () => {
  assert.throws(() => parseProjectPlanningResult('not json', context));
  assert.throws(() =>
    parseProjectPlanningResult(
      JSON.stringify({
        ...result,
        plan: {
          ...result.plan,
          organizationId: '01900000-0000-7000-8000-000000000001',
        },
      }),
      context,
    ),
  );
  assert.deepEqual(
    parseProjectPlanningResult(
      '{"status":"clarify","question":"Which organization?"}',
      context,
    ),
    { status: 'clarify', question: 'Which organization?' },
  );
});
