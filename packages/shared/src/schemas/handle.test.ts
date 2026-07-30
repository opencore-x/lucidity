import test from 'node:test';
import assert from 'node:assert/strict';
import { HandleSchema } from './user.js';
import { CreateMessageSchema } from './conversation.js';
import { normalizeHandle, isReservedHandle } from '../constants.js';

const claim = (input: string) => HandleSchema.safeParse(input);

test('normalizeHandle: strips @, trims, lowercases', () => {
  assert.equal(normalizeHandle('  @Ankit '), 'ankit');
  assert.equal(normalizeHandle('ANKIT'), 'ankit');
  assert.equal(normalizeHandle('@@ankit'), 'ankit');
});

test('HandleSchema: canonicalises rather than rejecting case and @', () => {
  // The whole point of transform-then-validate: a user typing "@Ankit" in the
  // onboarding field gets a valid handle, not a validation error telling them to
  // lowercase it themselves.
  for (const input of ['@Ankit', 'ANKIT', ' ankit ', '@ankit']) {
    const r = claim(input);
    assert.equal(r.success, true, `${input} should be accepted`);
    assert.equal(r.data, 'ankit');
  }
});

test('HandleSchema: accepts letters, numbers, underscores at the length bounds', () => {
  assert.equal(claim('abc').success, true);
  assert.equal(claim('a_1').success, true);
  assert.equal(claim('a'.repeat(20)).success, true);
});

test('HandleSchema: rejects out-of-range lengths', () => {
  assert.equal(claim('ab').success, false);
  assert.equal(claim('a'.repeat(21)).success, false);
});

test('HandleSchema: rejects characters that would break a URL or a mention', () => {
  for (const bad of [
    'an kit',
    'an.kit',
    'an-kit',
    'an/kit',
    'an@kit',
    'ankit!',
    'añkit',
  ]) {
    assert.equal(claim(bad).success, false, `${bad} should be rejected`);
  }
});

test('HandleSchema: rejects all-underscore handles', () => {
  // Matches HANDLE_PATTERN but is not a name; the separate refinement is what
  // catches it.
  assert.equal(claim('___').success, false);
  assert.equal(claim('____________').success, false);
});

test('HandleSchema: rejects reserved handles, case-insensitively', () => {
  // 'p' is load-bearing — public share links live at /p/<id>, so a user holding
  // @p could shadow every shared project.
  assert.equal(isReservedHandle('p'), true);
  for (const reserved of [
    'lucid',
    'Luce',
    'CLAUDE',
    'admin',
    'support',
    'api',
    'me',
  ]) {
    assert.equal(
      claim(reserved).success,
      false,
      `${reserved} should be reserved`,
    );
  }
});

test('HandleSchema: a reserved word as a substring is still claimable', () => {
  // Reservation is exact-match, not substring — otherwise @lucidfan is collateral.
  assert.equal(claim('lucidfan').success, true);
  assert.equal(claim('admin_ankit').success, true);
});

test('CreateMessageSchema: trims and rejects whitespace-only content', () => {
  const ok = CreateMessageSchema.safeParse({ content: '  hello  ' });
  assert.equal(ok.success, true);
  assert.equal(ok.data?.content, 'hello');

  // Whitespace must not be a way past the non-empty check.
  assert.equal(
    CreateMessageSchema.safeParse({ content: '   ' }).success,
    false,
  );
  assert.equal(CreateMessageSchema.safeParse({ content: '' }).success, false);
});

test('CreateMessageSchema: enforces the length ceiling after trimming', () => {
  assert.equal(
    CreateMessageSchema.safeParse({ content: 'a'.repeat(4000) }).success,
    true,
  );
  assert.equal(
    CreateMessageSchema.safeParse({ content: 'a'.repeat(4001) }).success,
    false,
  );
});
