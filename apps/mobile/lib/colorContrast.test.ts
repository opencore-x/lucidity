import { strict as assert } from 'node:assert';
import test from 'node:test';
import { contrastingLabel } from './colorContrast';

test('neutral and tinted filled controls retain readable labels', () => {
  for (const background of ['#000000', '#000', '#211F26', '#0000ff']) {
    assert.equal(contrastingLabel(background, '#ignored'), '#FFFFFF');
  }
  for (const background of ['#FFFFFF', '#fff', '#FFFF00', '#0A84FF']) {
    assert.equal(contrastingLabel(background, '#ignored'), '#000000');
  }
  assert.equal(contrastingLabel('transparent', '#fallback'), '#fallback');
});
