import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { NOT_PLACES, PLACE_ROUTES } from './placeRoutes';

const APP = join(__dirname, '..', 'app');

/** Every screen under `app/` that can be opened without a parameter, as its route. */
function screens(dir = APP): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('[') ? [] : screens(path);
    const name = entry.name;
    if (!name.endsWith('.tsx') || /^[_+]/.test(name) || name.includes('[') || name.includes('.android.')) return [];
    const route = `/${relative(APP, path)}`.replace(/\.tsx$/, '').replace(/\/index$/, '');
    return [route];
  });
}

test('every screen is a place Fast mode can open, or says why it is not', () => {
  const places = new Set(Object.values(PLACE_ROUTES));
  const missing = screens().filter((route) => !places.has(route) && !(route in NOT_PLACES));
  assert.deepEqual(missing, [], 'add these to PLACE_ROUTES (and COMMAND_DESTINATIONS) or to NOT_PLACES');
});

test('every route named here is still a screen', () => {
  const all = new Set(screens());
  const gone = [...Object.values(PLACE_ROUTES), ...Object.keys(NOT_PLACES)].filter(
    (route) => !route.includes('__inbox__') && !all.has(route)
  );
  assert.deepEqual(gone, []);
});
