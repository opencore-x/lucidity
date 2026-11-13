import test from 'node:test';
import assert from 'node:assert/strict';
import { worktreeTitleSchema, titleSuggestionRequestSchema, isTitleSuggestionEvent } from './workspaceTitle.js';

test('title metadata accepts task names and rejects generic, multiline and oversized names', () => {
  assert.equal(worktreeTitleSchema.parse(' Repair message delivery '), 'Repair message delivery');
  for (const value of ['', 'Worktree 42', 'Initial Greeting', 'Hello', 'a'.repeat(61), 'Two\nlines'])
    assert.equal(worktreeTitleSchema.safeParse(value).success, false);
  assert.equal(titleSuggestionRequestSchema.safeParse({ action: 'suggest-title', requestId: 'missing', title: 'Fix delivery' }).success, false);
});

test('only the internal suggestion tool is omitted from the conversation feed', () => {
  for (const name of ['suggest_worktree_title', 'mcp__lucidity__suggest_worktree_title', 'functions.mcp__lucidity__suggest_worktree_title', 'lucidity.suggest_worktree_title'])
    assert.ok(isTitleSuggestionEvent({ type: 'tool_call', name }));
  for (const name of ['mcp__other__suggest_worktree_title', 'mcp__lucidity__manage_worktree', 'Shell'])
    assert.equal(isTitleSuggestionEvent({ type: 'tool_call', name }), false);
  assert.equal(isTitleSuggestionEvent({ type: 'delta', name: 'suggest_worktree_title' }), false);
});
