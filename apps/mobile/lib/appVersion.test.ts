import test from 'node:test';
import assert from 'node:assert/strict';
import { describeRunningApp, readSource } from './appVersion';

test('the store build shows as built in', () => {
  assert.deepEqual(describeRunningApp({ version: '0.2.8', build: '1195', isEmbeddedLaunch: true }), {
    version: '0.2.8 (1195)',
    update: 'Built in',
    source: null,
  });
});

test('a dev build names the Metro it runs from and that checkout\'s commit', () => {
  const source = { branch: 'lucid-jev-fast-mode-toggle', commit: '55e2efde', edited: true };
  assert.deepEqual(describeRunningApp({ version: '0.2.8', build: '1453', isEmbeddedLaunch: true, metro: '192.168.1.6:8081', source }), {
    version: '0.2.8 (1453)',
    update: 'Metro 192.168.1.6:8081',
    source: 'lucid-jev-fast-mode-toggle · 55e2efde · edited',
  });
});

test('only a well-formed stamp is read', () => {
  assert.deepEqual(readSource({ branch: 'main', commit: 'abc1234' }), { branch: 'main', commit: 'abc1234', edited: false });
  assert.equal(readSource(null), null);
  assert.equal(readSource({ branch: 'main' }), null);
  assert.equal(readSource('main'), null);
});

test('an over-the-air update names its publish time and id, the store version stays', () => {
  const createdAt = new Date(2026, 8, 25, 11, 16);
  const app = { version: '0.2.8', build: 1194, updateId: '01a0d71a-1315-7dcd-a214-a16223c2c726', createdAt, isEmbeddedLaunch: false };
  assert.deepEqual(describeRunningApp({ ...app, source: { branch: 'main', commit: '90e7bdbc' } }), {
    version: '0.2.8 (1194)',
    update: '25 Sep, 11:16 · 01a0d71a',
    source: 'main · 90e7bdbc',
  });
});

test('missing pieces degrade instead of printing undefined', () => {
  assert.deepEqual(describeRunningApp({ version: '0.2.8', build: null, updateId: 'abcdef1234', isEmbeddedLaunch: false }), {
    version: '0.2.8',
    update: 'abcdef12',
    source: null,
  });
});
