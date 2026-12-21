import assert from 'node:assert/strict';
import test from 'node:test';
import { repositoryTint } from '../renderer/repositoryTint.js';

test('repository colors follow full IDs independently of order and neighboring repositories', () => {
  const ids = ['studio/lab', 'other/lab', '/checkout/tools', '/another/tools'];
  const colors = new Map(ids.map(id => [id, repositoryTint(id)]));
  assert.notEqual(colors.get('studio/lab'), colors.get('other/lab'));
  assert.notEqual(colors.get('/checkout/tools'), colors.get('/another/tools'));
  assert.equal(colors.get('studio/lab'), '#eca2a2');

  repositoryTint('studio/new');
  for (const id of [...ids].reverse()) assert.equal(repositoryTint(id), colors.get(id));
});

test('repository colors include white, gray, black, and a range of hues', () => {
  const colors = new Set(Array.from({ length: 100 }, (_, index) => repositoryTint(`studio/project-${index}`)));
  for (const tint of ['#ffffff', '#b5b5b5', '#696969', '#000000']) assert.ok(colors.has(tint));
  assert.ok(colors.size >= 14);
});
