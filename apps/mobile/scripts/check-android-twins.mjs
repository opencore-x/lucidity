#!/usr/bin/env node
/**
 * Finds every module that reaches @expo/ui/swift-ui on Android and has no Android twin.
 *
 * WHY THIS EXISTS. A missing twin is invisible to every other check. `tsc` passes,
 * `eslint` passes, Metro bundles, the APK installs, the app launches, and the screen is
 * black with three severity-W lines in logcat and no crash. In a release build there is
 * not even a red box. That is how the sign-in screen stayed blank for a month.
 *
 * It walks imports from the route files the way Metro resolves them, preferring a
 * `.android.tsx` sibling exactly as Metro's platform extension does, so what it reports
 * is what Android will actually load. A module with a twin stops the walk: the twin is
 * the Android implementation, and whatever the iOS file imports below it is irrelevant.
 *
 *   node scripts/check-android-twins.mjs           # report, exit 1 if anything is unsafe
 *   node scripts/check-android-twins.mjs --routes  # group by the route that reaches it
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const EXTS = ['.android.tsx', '.android.ts', '.tsx', '.ts', '.jsx', '.js'];
// Only the VIEWS entry point blocks a render. `@expo/ui/swift-ui/modifiers` is pure JS
// that builds `{$type, ...params}` descriptor objects, and its one native call is
// `requireNativeModule('ExpoUI')`, which resolves on Android because ExpoUI is registered
// there too. Nothing consumes the descriptors on Android, so importing them is inert.
// Counting them made `lib/ui/modifiers.ts` and `lib/ui/font.ts` look like the two biggest
// problems in the app when neither breaks anything.
// `import type { ... } from '@expo/ui/swift-ui'` is erased before the bundle, so it never
// reaches Android and must not count. A value import on the same path does.
const SWIFT_UI = /(?<!import\s+type\s*\{[^}]{0,400}\}\s*)from\s+['"]@expo\/ui\/swift-ui['"]/;
const IMPORT_RE = /(?:from\s+|import\s*\(|require\s*\(\s*)['"]([^'"]+)['"]/g;

const byRoute = process.argv.includes('--routes');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.[jt]sx?$/.test(name)) out.push(p);
  }
  return out;
}

/** Resolve a specifier the way Metro does on Android: platform extension first. */
function resolveImport(spec, fromFile) {
  let base;
  if (spec.startsWith('@/')) base = join(ROOT, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec);
  else return null; // node_modules, not ours to twin
  for (const ext of EXTS) if (existsSync(base + ext)) return base + ext;
  for (const ext of EXTS)
    if (existsSync(join(base, 'index' + ext))) return join(base, 'index' + ext);
  return null;
}

function hasAndroidTwin(file) {
  const stem = file.replace(/\.(tsx|ts|jsx|js)$/, '');
  if (/\.android$/.test(stem)) return true;
  return EXTS.some((e) => e.startsWith('.android') && existsSync(stem + e));
}

const routes = walk(join(ROOT, 'app')).filter(
  (f) => !/\/\+|\/_layout\./.test(f) || /_layout\./.test(f)
);
const unsafe = new Map(); // file -> Set of routes that reach it
const seen = new Set();

function visit(file, route, chain) {
  if (seen.has(file + '|' + route)) return;
  seen.add(file + '|' + route);

  const src = readFileSync(file, 'utf8');
  if (SWIFT_UI.test(src) && !hasAndroidTwin(file)) {
    if (!unsafe.has(file)) unsafe.set(file, { routes: new Set(), chain });
    unsafe.get(file).routes.add(route);
  }

  for (const m of src.matchAll(IMPORT_RE)) {
    const target = resolveImport(m[1], file);
    // A module with a twin IS the Android implementation, so stop: what the iOS file
    // imports underneath it never loads on Android.
    if (target && !hasAndroidTwin(target)) visit(target, route, [...chain, file]);
  }
}

for (const route of routes) {
  const rel = relative(ROOT, route);
  if (hasAndroidTwin(route)) continue;
  visit(route, rel, []);
}

if (unsafe.size === 0) {
  console.log(
    'check-android-twins: clean, every SwiftUI module reachable from a route has an Android twin'
  );
  process.exit(0);
}

console.log(
  `check-android-twins: ${unsafe.size} module(s) import @expo/ui/swift-ui with no .android twin\n`
);
if (byRoute) {
  const routeMap = new Map();
  for (const [file, { routes: rs }] of unsafe)
    for (const r of rs) (routeMap.get(r) ?? routeMap.set(r, []).get(r)).push(relative(ROOT, file));
  for (const [r, files] of [...routeMap].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${r}  (${files.length})`);
    for (const f of files.sort()) console.log(`      ${f}`);
  }
} else {
  const rows = [...unsafe].map(([file, { routes: rs }]) => ({
    file: relative(ROOT, file),
    n: rs.size,
  }));
  rows.sort((a, b) => b.n - a.n || a.file.localeCompare(b.file));
  for (const { file, n } of rows) console.log(`  ${String(n).padStart(3)} route(s)  ${file}`);
  console.log(
    '\n  Sorted by how many routes each one blanks, so the top of the list is the leverage.'
  );
  console.log('  Re-run with --routes to see it grouped the other way.');
}
process.exit(1);
