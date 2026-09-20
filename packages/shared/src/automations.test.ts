import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AutomationCommandSchema,
  AgentAutomationInputSchema,
  DeckDesignerInputSchema,
} from './automations.js';
import { HarnessRequestSchema } from './schemas/harness.js';

const input = {
  repoId: 'lucidity',
  pinterestUrl: 'https://in.pinterest.com/ankit/design/',
  figmaUrl: 'https://www.figma.com/design/abc/Deck',
  brief: 'Explore typography',
  schedule: { timezone: 'Asia/Kolkata' },
};
test('designer configuration rejects bad sources and unbounded schedules and budgets', () => {
  assert.equal(DeckDesignerInputSchema.parse(input).enabled, false);
  for (const patch of [
    { pinterestUrl: '' },
    { pinterestUrl: 'pinterest' },
    { figmaUrl: '' },
    { figmaUrl: 'not a URL' },
    { pinterestUrl: 'https://evil.test/board' },
    { pinterestUrl: 'https://pinterest.com/search/pins/?q=cards' },
    { figmaUrl: 'https://www.figma.com/community' },
    { figmaUrl: 'https://token@www.figma.com/design/abc/Deck' },
    { schedule: { timezone: 'not-a-zone' } },
    { schedule: { timezone: 'Asia/Kolkata', time: '25:00' } },
    {
      schedule: {
        timezone: 'Asia/Kolkata',
        frequency: 'interval',
        everyHours: 5,
      },
    },
    { timeoutMinutes: 1000 },
    { maxDirections: 10 },
    { maxToolCalls: 100000 },
    { command: 'arbitrary' },
  ])
    assert.equal(
      DeckDesignerInputSchema.safeParse({ ...input, ...patch }).success,
      false,
    );
});
test('room automation read and write operations share validated command contracts', () => {
  const base = { id: '00000000-0000-7000-8000-000000000000' };
  assert.equal(
    HarnessRequestSchema.parse({ ...base, kind: 'getAutomations', limit: 10 })
      .kind,
    'getAutomations',
  );
  assert.equal(
    HarnessRequestSchema.safeParse({
      ...base,
      kind: 'getAutomations',
      limit: 10000,
    }).success,
    false,
  );
  assert.equal(
    HarnessRequestSchema.parse({
      ...base,
      kind: 'automation',
      command: { action: 'save', input },
    }).kind,
    'automation',
  );
  assert.equal(
    AutomationCommandSchema.safeParse({
      action: 'revise',
      runId: 'run',
      feedback: '   ',
    }).success,
    false,
  );
});

test('general inputs enforce sources and budgets without requiring design setup', () => {
  const input = {
    workflow: 'agent',
    name: 'Plan',
    brief: 'Plan next week',
    schedule: { frequency: 'manual', timezone: 'Asia/Kolkata' },
  };
  assert.equal(AgentAutomationInputSchema.parse(input).enabled, false);
  assert.equal(
    AgentAutomationInputSchema.safeParse({ ...input, sources: ['repository'] })
      .success,
    false,
  );
  assert.equal(
    AgentAutomationInputSchema.safeParse({ ...input, sources: ['shell'] })
      .success,
    false,
  );
  assert.equal(
    AgentAutomationInputSchema.safeParse({ ...input, timeoutMinutes: 0 })
      .success,
    false,
  );
  assert.equal(
    AgentAutomationInputSchema.safeParse({ ...input, maxToolCalls: 1000 })
      .success,
    false,
  );
  assert.equal(
    DeckDesignerInputSchema.safeParse({
      figmaUrl: 'https://www.figma.com/design/abc/Interface',
      brief: 'Create a booking screen',
      schedule: input.schedule,
    }).success,
    true,
  );
});
