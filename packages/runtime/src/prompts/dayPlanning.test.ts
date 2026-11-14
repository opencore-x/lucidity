import test from 'node:test';
import assert from 'node:assert/strict';
import { createLucidHarness } from '../harness/index.js';
import { ProviderRouter } from '../executor/providerRouter.js';
import { buildDayPlanningPrompt, parseDayPlanningResult } from './dayPlanning.js';
import type { AgentExecutor, ExecutorRunInput } from '../executor/types.js';
import type { DayPlanningContext } from '@lucidity/shared';

const project = { id: '01900000-0000-7000-8000-000000000001', name: 'Jaquar', key: 'JAQ' };
const transcript = 'And\nmy room is messy I want to clean it up\nI\nwant to go for a haircut. Jaquar task 37 is my main priority.';
const extraction = { actions: [
  { words: 'my room is messy I want to clean it up', title: 'Clean my room', projectId: null, taskNumber: null, focus: false },
  { words: 'I\nwant to go for a haircut', title: 'Get a haircut', projectId: null, taskNumber: null, focus: false },
  { words: 'Jaquar task 37 is my main priority', title: 'Work on Jaquar task 37', projectId: project.id, taskNumber: 37, focus: true },
], questions: [] };
const context: DayPlanningContext = { phase: 'extract', projects: [project] };

test('whole-transcript planning uses only the dedicated thinking executor and preserves its output', async () => {
  let sent: ExecutorRunInput | undefined;
  const never: AgentExecutor = { name: 'chat', async run() { throw new Error('Must not use chat'); } };
  const harness = createLucidHarness({ executor: never, chatExecutor: never,
    planningExecutor: { name: 'planning', async run(input) { sent = input; return { text: JSON.stringify(extraction), sessionId: 'private' }; } },
    persona: 'secret', mcp: { configPath: '/private' }, agent: { permissionMode: 'auto', cwd: '/private' } });
  const events = [];
  for await (const event of harness.askStream({ user: { name: 'User' }, prompt: transcript, dayPlan: context,
    resume: 'chat-session', memory: 'private memory', images: [{ mediaType: 'image/png', dataBase64: 'secret' }], model: 'haiku', effort: 'low' })) events.push(event);
  assert.deepEqual(JSON.parse(events.at(-1)!.type === 'done' ? (events.at(-1) as { text: string }).text : ''), extraction);
  assert.equal(JSON.parse(sent!.userPrompt).transcript, transcript);
  assert.equal(sent?.effort, 'high');
  assert.equal(sent?.noTools, true);
  assert.equal(sent?.outputSchema?.$schema, 'http://json-schema.org/draft-07/schema#');
  for (const key of ['resume', 'mcp', 'cwd', 'permissionMode', 'images', 'model'] as const) assert.equal(sent?.[key], undefined);
  assert.doesNotMatch(sent!.systemPrompt!, /private memory|secret/);
  assert.equal((events.at(-1) as { sessionId?: string }).sessionId, undefined);
});
test('extraction rejects invented evidence, unknown projects, filler titles and competing focus', () => {
  assert.deepEqual(parseDayPlanningResult(JSON.stringify(extraction), transcript, context), extraction);
  for (const patch of [{ words: 'invented action' }, { projectId: '01900000-0000-7000-8000-000000000099' }, { title: 'And' }, { focus: true }]) {
    assert.throws(() => parseDayPlanningResult(JSON.stringify({ ...extraction, actions: [{ ...extraction.actions[0], ...patch }, ...extraction.actions.slice(1)] }), transcript, context));
  }
  assert.throws(() => parseDayPlanningResult(JSON.stringify({ ...extraction, deadlines: [] }), transcript, context));
});

test('an explicit planning retry uses Codex even when Claude is the configured default', async () => {
  let claudeCalls = 0;
  const never: AgentExecutor = { name: 'signed-out-claude', async run() { claudeCalls++; throw new Error('Claude needs sign-in'); } };
  const calls: ExecutorRunInput[] = [];
  const codex: AgentExecutor = { name: 'codex', async run(input) {
    calls.push(input);
    return { text: JSON.stringify(extraction), sessionId: 'isolated' };
  } };
  const planning = new ProviderRouter({ claude: never, codex }, () => ({ provider: 'claude', model: 'opus' }));
  const harness = createLucidHarness({ executor: never, planningExecutor: planning, persona: 'Planner' });
  const result = await harness.ask({ user: { name: 'User' }, prompt: transcript, dayPlan: context, provider: 'codex' });
  assert.deepEqual(JSON.parse(result.text), extraction);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.noTools, true);
  assert.equal(calls[0]?.model, undefined);
  assert.equal(calls[0]?.resume, undefined);
  assert.equal(result.sessionId, undefined);
  assert.equal(claudeCalls, 0);
});

test('tool-free planning falls back after the default provider requires sign-in', async () => {
  const attempts: { provider: string; input: ExecutorRunInput }[] = [];
  const planning = new ProviderRouter({
    claude: { name: 'claude', async run(input) {
      attempts.push({ provider: 'claude', input });
      throw new Error('Claude needs sign-in');
    } },
    codex: { name: 'codex', async run(input) {
      attempts.push({ provider: 'codex', input });
      return { text: JSON.stringify(extraction), sessionId: 'isolated' };
    } },
  }, () => ({ provider: 'claude', model: 'opus' }));
  const harness = createLucidHarness({ executor: planning, planningExecutor: planning, persona: 'Planner' });
  const result = await harness.ask({ user: { name: 'User' }, prompt: transcript, dayPlan: context });
  assert.deepEqual(JSON.parse(result.text), extraction);
  assert.deepEqual(attempts.map(({ provider }) => provider), ['claude', 'codex']);
  const [primary, fallback] = attempts;
  assert.ok(primary && fallback);
  assert.equal(fallback.input.noTools, true);
  assert.equal(fallback.input.model, undefined);
  assert.equal(fallback.input.resume, undefined);
  assert.deepEqual(fallback.input.outputSchema, primary.input.outputSchema);
  assert.equal(fallback.input.userPrompt, primary.input.userPrompt);
  assert.equal(result.sessionId, undefined);
});
test('task matching requires complete per-action candidate references and project-scoped numbers', () => {
  const candidate = { id: '01900000-0000-7000-8000-000000000037', title: 'Test modules', projectId: project.id, projectName: project.name, taskNumber: 37 };
  const matching: DayPlanningContext = { phase: 'match', actions: extraction.actions, candidates: [{ actionIndex: 2, tasks: [candidate] }] };
  const result = { matches: extraction.actions.map((_, actionIndex) => ({ actionIndex, taskId: actionIndex === 2 ? candidate.id : null, question: null })) };
  assert.deepEqual(parseDayPlanningResult(JSON.stringify(result), transcript, matching), result);
  for (const matches of [result.matches.slice(1), [result.matches[0], result.matches[0], result.matches[2]],
    [{ ...result.matches[0], taskId: candidate.id }, ...result.matches.slice(1)]])
    assert.throws(() => parseDayPlanningResult(JSON.stringify({ matches }), transcript, matching));
  assert.throws(() => parseDayPlanningResult(JSON.stringify(result), transcript, { ...matching, actions: matching.actions.map((a) => ({ ...a, projectId: null })) }));
  assert.match(buildDayPlanningPrompt(transcript, matching).systemPrompt, /SAME intended work/);
});
