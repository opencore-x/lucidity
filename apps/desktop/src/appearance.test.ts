import test from 'node:test';
import assert from 'node:assert/strict';
import { applyWindowAppearance } from './appearance.js';

test('sidebar vibrancy follows accessibility changes and leaves other platforms opaque', () => {
  const calls: unknown[][] = [];
  const window = { setVibrancy: (value: unknown) => { calls.push(['vibrancy', value]); }, setBackgroundColor: (value: string) => { calls.push(['background', value]); } };
  const preferences = { prefersReducedTransparency: false, shouldUseHighContrastColors: false };
  applyWindowAppearance(window, preferences, 'darwin');
  assert.deepEqual(calls.splice(0), [['vibrancy', 'sidebar'], ['background', '#00000000']]);
  for (const preference of ['prefersReducedTransparency', 'shouldUseHighContrastColors']) {
    applyWindowAppearance(window, { ...preferences, [preference]: true }, 'darwin');
    assert.deepEqual(calls.splice(0), [['vibrancy', null], ['background', '#202020']]);
  }
  for (const platform of ['win32', 'linux'] as const) {
    applyWindowAppearance(window, preferences, platform);
    assert.deepEqual(calls.splice(0), [['background', '#202020']]);
  }
});
