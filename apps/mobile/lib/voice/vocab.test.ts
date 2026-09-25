import test from 'node:test';
import assert from 'node:assert/strict';
import { LUCID_VOCAB, spokenVocabulary } from './vocab';

test('your names join the fixed words, cut to how they are said', () => {
  const words = spokenVocabulary([
    'Neucleosoft',
    'neucleosoft/K5',
    'Finance 💵',
    'M10: Journal — Lucid knows what’s actually happening',
    'Markdown Notes (vault)',
    'M2: Productivity (Capture, Calendar, AI, Search, Habits & Goals)',
    'Web App (Vite SPA + shadcn) → also PWA & desktop shell',
    'Lucid', // already a fixed word
    'A very long name that nobody would ever say',
  ]);
  assert.deepEqual(words.slice(0, LUCID_VOCAB.length), LUCID_VOCAB);
  assert.deepEqual(words.slice(LUCID_VOCAB.length), ['Neucleosoft', 'neucleosoft K5', 'Finance', 'Journal', 'Markdown Notes', 'Productivity', 'Web App']);
});

test('the list stays short enough to bias anything', () => {
  assert.equal(spokenVocabulary(Array.from({ length: 300 }, (_, i) => `Project ${i}`)).length, 100);
});
