import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChatSystemPrompt, buildChatToolsNote } from './chat.js';

const USER = { name: 'Ada' };

test('includes persona, conversational framing, and the name', () => {
  const sys = buildChatSystemPrompt({ persona: 'PERSONA', user: USER });
  assert.ok(sys.startsWith('PERSONA\n---'));
  assert.ok(sys.includes('live, back-and-forth conversation with Ada'));
  assert.ok(!sys.includes('undefined'));
});

test('weaves in memory and context when provided', () => {
  const sys = buildChatSystemPrompt({
    persona: 'PERSONA',
    user: USER,
    memory: '- Prefers mornings',
    context: "Today's tasks: File taxes",
  });
  assert.ok(sys.includes('What you remember about Ada:\n- Prefers mornings'));
  assert.ok(
    sys.includes("Context for this session:\nToday's tasks: File taxes"),
  );
});

test('weaves in the notes seam', () => {
  const sys = buildChatSystemPrompt({
    persona: 'P',
    user: USER,
    notes: '- Idea (idea.md)',
  });
  assert.ok(sys.includes("Recent notes from Ada's vault:\n- Idea (idea.md)"));
});

test('omits memory/context sections when absent', () => {
  const sys = buildChatSystemPrompt({ persona: 'PERSONA', user: USER });
  assert.ok(!sys.includes('What you remember'));
  assert.ok(!sys.includes('Context for this session'));
});

test('falls back to a generic name', () => {
  assert.ok(
    buildChatSystemPrompt({ persona: 'P', user: { name: '' } }).includes(
      'conversation with the user',
    ),
  );
});

test('buildChatToolsNote: no tools → honest read-only statement', () => {
  const note = buildChatToolsNote('Ada', false);
  assert.match(note, /no tools/i);
  assert.match(note, /cannot change Ada's tasks/i);
});

test('buildChatToolsNote: tools on → names what it can do, including delete + memory', () => {
  const note = buildChatToolsNote('Ada', true, { tasks: true, memory: true });
  assert.match(note, /live tools/i);
  assert.match(note, /deleting them/i);
  assert.match(note, /long-term memory/i);
  assert.match(note, /cannot access files or run a shell/i);
});

test('buildChatToolsNote: honors per-capability flags (memory-only)', () => {
  const note = buildChatToolsNote('Ada', true, { tasks: false, memory: true });
  assert.match(note, /long-term memory/i);
  assert.doesNotMatch(note, /Lucidity tasks/i);
  assert.doesNotMatch(note, /search_journal/);
});

test('past-event retrieval is explicit and scoped to available journal tools', () => {
  const note = buildChatToolsNote('Ada', true, { tasks: true, memory: false });
  assert.match(note, /search_journal/);
  assert.match(note, /read_journal_day/);
  assert.match(note, /before saying you cannot find details/);
  assert.match(note, /localDate/);
  assert.doesNotMatch(buildChatToolsNote('Ada', false), /search_journal/);
});

// ---- Puny God shell tier (task #330) ---------------------------------------

test('buildChatToolsNote: shell on → says it can run a shell + edit files, in the cwd', () => {
  const note = buildChatToolsNote('Ada', false, undefined, {
    cwd: '/Users/ada/Projects',
  });
  assert.match(note, /run shell commands/i);
  assert.match(note, /read, write, and edit files/i);
  assert.match(note, /\/Users\/ada\/Projects/);
  // The old hard "cannot run a shell" caveat must be gone.
  assert.doesNotMatch(note, /cannot access files or run a shell/i);
});

test('buildChatToolsNote: shell on → appends the light guardrail', () => {
  const note = buildChatToolsNote('Ada', false, undefined, {
    cwd: '/Users/ada/Projects',
  });
  assert.match(note, /isn't a sandbox/i);
  assert.match(note, /read-only checks/i);
  assert.match(note, /destructive or irreversible/i);
});

test('buildChatToolsNote: shell + MCP stack — both are named, no shell caveat', () => {
  const note = buildChatToolsNote(
    'Ada',
    true,
    { tasks: true, memory: true },
    { cwd: '/wd' },
  );
  assert.match(note, /Lucidity tasks/i);
  assert.match(note, /long-term memory/i);
  assert.match(note, /run shell commands/i);
  assert.doesNotMatch(note, /cannot access files or run a shell/i);
});

test('buildChatToolsNote: shell off → keeps the no-shell caveat', () => {
  const note = buildChatToolsNote('Ada', true, { tasks: true, memory: true });
  assert.match(note, /cannot access files or run a shell/i);
  assert.doesNotMatch(note, /run shell commands/i);
});

test('tools note is injected into the system prompt', () => {
  const sys = buildChatSystemPrompt({
    persona: 'P',
    user: USER,
    tools: 'TOOLS-LINE-HERE',
  });
  assert.ok(sys.includes('TOOLS-LINE-HERE'));
});

// ---- Stated importance (#320) ----------------------------------------------
// "That's really important" is the best signal in the system — a direct human judgment
// rather than something inferred from a due date. These lock in that the prompt tells
// Lucid to RECORD it, and that each half is gated on its own capability.

test('with tasks on, the note tells Lucid to raise priority or create a task', () => {
  const note = buildChatToolsNote('Ankit', true, {
    tasks: true,
    memory: false,
  });
  assert.match(note, /says something is important/);
  assert.match(note, /raise its priority/);
  assert.match(note, /create one/);
});

test('with memory on, the note tells Lucid to remember the pattern', () => {
  const note = buildChatToolsNote('Ankit', true, {
    tasks: false,
    memory: true,
  });
  assert.match(note, /says something is important/);
  assert.match(note, /remember/i);
  // Nothing about task priority — that capability is off.
  assert.doesNotMatch(note, /raise its priority/);
});

test('with no tools at all, there is no importance instruction to follow', () => {
  const note = buildChatToolsNote('Ankit', false);
  assert.doesNotMatch(note, /says something is important/);
});

test('automation chat capability explains real jobs independently of task access', () => {
  const note = buildChatToolsNote('Ankit', true, {
    tasks: false,
    memory: false,
    automations: true,
  });
  assert.match(note, /manage saved Lucidity automations/);
  assert.match(note, /get_automations/);
  assert.doesNotMatch(note, /creating, updating, completing, and deleting/);
  assert.doesNotMatch(
    buildChatToolsNote('Ankit', true, { tasks: true, memory: false }),
    /manage saved Lucidity automations/,
  );
});

test('webhook guidance separates a signed sample from enabling and delivery', () => {
  const caps = { tasks: false, memory: false, automations: true };
  const note = buildChatToolsNote('Ada', true, caps);
  assert.match(note, /list_webhook_automations first.*selected ID/);
  assert.match(note, /selection never authorizes changes/);
  assert.match(note, /authorized provider or browser tool.*exact endpoint and event/);
  assert.match(note, /Clerk.*Testing → user.created → Send Example/);
  assert.match(note, /verifiedAt.*without Activity, push or a new lastDeliveryAt/);
  assert.match(note, /manage_webhook_automation only when authorized/);
  assert.doesNotMatch(buildChatToolsNote('Ada', false, caps), /list_webhook_automations/);
  assert.doesNotMatch(buildChatToolsNote('Ada', true, { ...caps, automations: false }), /list_webhook_automations/);
});
