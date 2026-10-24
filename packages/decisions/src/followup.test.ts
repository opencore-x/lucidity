import test from 'node:test';
import assert from 'node:assert/strict';
import {
  followupInstant,
  followupIntent,
  followupReference,
  followupTime,
  type FollowupReference,
} from './followup.js';

const source = (
  id: string,
  userId: string,
  name: string,
): FollowupReference => ({
  source: { kind: 'message', conversationId: 'conversation', messageId: id },
  userId,
  name,
  handle: name.toLowerCase(),
});
const own = source('invoking-message', 'alice', 'Alice');
test('only explicit requests create private reminders or drafts, including requests to send', () => {
  for (const text of [
    'hey @lucid remind me of this',
    '@lucid follow up tomorrow',
    '@lucid if Bob has not replied by tomorrow, remind me',
  ])
    assert.equal(followupIntent(text), 'reminder');
  assert.equal(followupIntent('@lucid send a follow-up to Bob'), 'draft');
  for (const text of [
    '@lucid explain how reminders work',
    '@lucid fix the reminder scheduler',
    '@lucid do not remind me',
    '@lucid summarize: remind me tomorrow',
  ])
    assert.equal(followupIntent(text), null);
});
test('references retain exact source identity and ambiguous people are not guessed', () => {
  const first = source('old-bob', 'bob', 'Bob'),
    latest = source('new-bob', 'bob', 'Bob');
  const other = source('other-person', 'carol', 'Carol');
  assert.deepEqual(
    followupReference("@lucid follow up on Bob's last message tomorrow", own, [
      first,
      latest,
      other,
    ]),
    latest,
  );
  assert.deepEqual(
    followupReference('@lucid remind me of this', own, [first, other]),
    other,
  );
  assert.equal(followupReference('@lucid remind me of this', own, []), null);
  assert.equal(
    followupReference('@lucid follow up on her last message', own, [
      first,
      other,
    ]),
    null,
  );
  assert.deepEqual(
    followupReference('@lucid follow up on my last message', own, [
      source('my-last', 'alice', 'Alice'),
      other,
    ]),
    source('my-last', 'alice', 'Alice'),
  );
  assert.equal(
    followupReference("@lucid follow up on Bob's last message", own, [
      first,
      source('different-bob', 'bob2', 'Bob Smith'),
    ]),
    null,
  );
  assert.deepEqual(
    followupReference('@lucid remind me to buy milk', own, [first]),
    own,
  );
});
test('time parsing anchors to the request timezone and requires an exact, unambiguous time', () => {
  const now = '2026-10-24T18:00:00Z';
  assert.equal(
    followupTime('@lucid remind me tomorrow at 3pm', now, 'Asia/Kolkata'),
    '2026-10-25T09:30:00Z',
  );
  for (const text of [
    'tomorrow',
    'tomorrow afternoon',
    'tomorrow at 6',
    '03/04 at 3pm',
    'tomorrow at 3pm or Friday at 4pm',
    'every day at 3pm',
  ])
    assert.equal(followupTime(text, now, 'Asia/Kolkata'), null, text);
  assert.equal(followupTime('tomorrow at 3pm', now), null);
});
test('DST skipped and repeated local times require clarification; elapsed durations remain exact', () => {
  assert.equal(
    followupInstant('2026-03-08', '02:30', 'America/New_York'),
    null,
  );
  assert.equal(
    followupInstant('2026-11-01', '01:30', 'America/New_York'),
    null,
  );
  assert.equal(
    followupInstant('2026-03-08', '03:30', 'America/New_York'),
    '2026-03-08T07:30:00Z',
  );
  assert.equal(
    followupTime(
      'remind me in 2 hours',
      '2026-03-08T06:30:00Z',
      'America/New_York',
    ),
    '2026-03-08T08:30:00Z',
  );
});
