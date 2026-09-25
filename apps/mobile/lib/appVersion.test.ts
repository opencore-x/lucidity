import test from 'node:test';
import assert from 'node:assert/strict';
import { describeRunningApp } from './appVersion';

test('the store build shows as built in', () => {
  assert.deepEqual(describeRunningApp({ version: '0.2.8', build: '1195', isEmbeddedLaunch: true }), {
    version: '0.2.8 (1195)',
    update: 'Built in',
  });
});

test('an over-the-air update names its publish time and id, the store version stays', () => {
  const createdAt = new Date(2026, 8, 25, 11, 16);
  const app = { version: '0.2.8', build: 1194, updateId: '01a0d71a-1315-7dcd-a214-a16223c2c726', createdAt, isEmbeddedLaunch: false };
  assert.deepEqual(describeRunningApp(app), { version: '0.2.8 (1194)', update: '25 Sep, 11:16 · 01a0d71a' });
});

test('missing pieces degrade instead of printing undefined', () => {
  assert.deepEqual(describeRunningApp({ version: '0.2.8', build: null, updateId: 'abcdef1234', isEmbeddedLaunch: false }), {
    version: '0.2.8',
    update: 'abcdef12',
  });
});
