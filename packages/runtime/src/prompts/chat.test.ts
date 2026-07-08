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
  assert.ok(sys.includes("Context for this session:\nToday's tasks: File taxes"));
});

test('weaves in the notes seam', () => {
  const sys = buildChatSystemPrompt({ persona: 'P', user: USER, notes: '- Idea (idea.md)' });
  assert.ok(sys.includes("Recent notes from Ada's vault:\n- Idea (idea.md)"));
});

test('omits memory/context sections when absent', () => {
  const sys = buildChatSystemPrompt({ persona: 'PERSONA', user: USER });
  assert.ok(!sys.includes('What you remember'));
  assert.ok(!sys.includes('Context for this session'));
});

test('falls back to a generic name', () => {
  assert.ok(buildChatSystemPrompt({ persona: 'P', user: { name: '' } }).includes('conversation with the user'));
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
});

test('tools note is injected into the system prompt', () => {
  const sys = buildChatSystemPrompt({ persona: 'P', user: USER, tools: 'TOOLS-LINE-HERE' });
  assert.ok(sys.includes('TOOLS-LINE-HERE'));
});
