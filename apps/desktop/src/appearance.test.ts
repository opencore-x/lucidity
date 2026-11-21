import test from 'node:test';
import assert from 'node:assert/strict';
import { applyWindowAppearance } from './appearance.js';

function fixture() {
  const calls: unknown[][] = [];
  const window = {
    setVibrancy: (value: unknown) => { calls.push(['vibrancy', value]); },
    setBackgroundMaterial: (value: unknown) => { calls.push(['material', value]); },
    setBackgroundColor: (value: string) => { calls.push(['background', value]); },
  };
  const preferences = { prefersReducedTransparency: false, shouldUseHighContrastColors: false };
  return { calls, window, preferences };
}

test('Mac sidebar vibrancy follows accessibility changes', () => {
  const { calls, window, preferences } = fixture();
  applyWindowAppearance(window, preferences, 'darwin');
  assert.deepEqual(calls.splice(0), [['vibrancy', 'sidebar'], ['background', '#00000000']]);
  for (const preference of ['prefersReducedTransparency', 'shouldUseHighContrastColors']) {
    applyWindowAppearance(window, { ...preferences, [preference]: true }, 'darwin');
    assert.deepEqual(calls.splice(0), [['vibrancy', null], ['background', '#202020']]);
  }
});

test('Windows Acrylic follows accessibility changes and restores the backdrop', () => {
  const { calls, window, preferences } = fixture();
  for (const preference of ['prefersReducedTransparency', 'shouldUseHighContrastColors']) {
    applyWindowAppearance(window, preferences, 'win32', '10.0.22621');
    assert.deepEqual(calls.splice(0), [['material', 'acrylic'], ['background', '#00000000']]);
    applyWindowAppearance(window, { ...preferences, [preference]: true }, 'win32', '10.0.22621');
    assert.deepEqual(calls.splice(0), [['material', 'none'], ['background', '#202020']]);
  }
  applyWindowAppearance(window, preferences, 'win32', '10.0.26100');
  assert.deepEqual(calls.splice(0), [['material', 'acrylic'], ['background', '#00000000']]);
});

test('older Windows and other platforms retain an opaque backdrop', () => {
  const { calls, window, preferences } = fixture();
  for (const osRelease of ['10.0.19045', '10.0.22000', '10.0.22620', '6.3.9600', 'unknown']) {
    applyWindowAppearance(window, preferences, 'win32', osRelease);
    assert.deepEqual(calls.splice(0), [['background', '#202020']]);
  }
  applyWindowAppearance(window, preferences, 'linux', '10.0.26100');
  assert.deepEqual(calls.splice(0), [['background', '#202020']]);
});
