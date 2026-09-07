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

/**
 * Every name a module exports, near enough for a drift check.
 *
 * Deliberately shallow: `export * from './x'` is followed one level, because that is the
 * idiom the twins use and re-exporting a barrel by hand is exactly what goes wrong.
 */
function exportsOf(file, depth = 0) {
  const src = readFileSync(file, 'utf8');
  const names = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+(\w+)/g))
    names.add(m[1]);
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g))
    for (let raw of m[1].split(',')) {
      raw = raw.trim();
      if (!raw || raw.startsWith('type ')) continue;
      names.add(raw.split(/\s+as\s+/).pop().trim());
    }
  if (depth < 2)
    for (const m of src.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)) {
      const target = resolveImport(m[1], file);
      if (target) for (const n of exportsOf(target, depth + 1)) names.add(n);
    }
  return names;
}

/**
 * A twin that exports LESS than the file it replaces is a landmine: every caller of the
 * missing name gets `undefined` on Android and dies at the point of use, pointing at a line
 * that is perfectly correct. `squircleFootprint` went missing from `JumpRow.android.tsx` this
 * way and took down the whole Tasks screen with "undefined is not a function" thrown from a
 * bit of arithmetic two files away.
 */
function exportDrift() {
  const out = [];
  for (const file of walk(join(ROOT, 'components')).concat(walk(join(ROOT, 'lib')))) {
    if (/\.android\.[jt]sx?$/.test(file)) continue;
    const twin = EXTS.filter((e) => e.startsWith('.android'))
      .map((e) => file.replace(/\.(tsx|ts|jsx|js)$/, e))
      .find((c) => existsSync(c));
    if (!twin) continue;
    const missing = [...exportsOf(file)].filter((n) => !exportsOf(twin).has(n));
    if (missing.length) out.push({ file: relative(ROOT, file), twin: relative(ROOT, twin), missing });
  }
  return out;
}

/**
 * Every SF Symbol the app names against what `lib/icons/sfToLucide.ts` knows.
 *
 * The map used to throw on an unmapped name, on the theory that a silent hole is worse than a
 * loud failure. That was wrong in the worst way: `tray.fill` took the entire Tasks screen down
 * and the blank screen it left was far harder to read than a missing glyph. The lookup warns
 * now, and the strictness lives here instead — caught before it ships, without taking a screen
 * with it.
 */
/**
 * Symbols that reach `systemName` through a lookup table rather than a literal.
 *
 * `systemName={KIND_ICON[item.kind]}` is invisible to every pattern above, and the table it
 * reads is an ordinary const object several screens up the file. Two of `notifications.tsx`'s
 * four kind icons were unmapped for the whole port and drew a bare dot on Android, with the
 * checker reporting a clean run — which is worse than not checking, because the clean run is
 * what you believe.
 *
 * Resolved rather than guessed: find the identifier actually indexed at a `systemName` /
 * `systemImage` site, then read that identifier's own declaration in the same file. A table
 * named for icons whose values are not symbols is not a thing, but a file full of dotted
 * strings very much is, so keying off the use site is what keeps this from reporting
 * `expo-router` as a missing icon.
 */
function symbolsFromLookupMaps(text) {
  const out = new Set();
  const names = new Set(
    [...text.matchAll(/(?:systemName|systemImage|name)=\{([A-Z][A-Za-z0-9_]*)\s*\[/g)].map(
      (m) => m[1]
    )
  );
  for (const name of names) {
    const start = text.search(new RegExp(`const\\s+${name}\\s*=\\s*\\{`));
    if (start < 0) continue;
    const open = text.indexOf('{', start);
    let depth = 0;
    let end = open;
    for (; end < text.length; end++) {
      if (text[end] === '{') depth++;
      else if (text[end] === '}' && --depth === 0) break;
    }
    for (const m of text.slice(open, end).matchAll(/:\s*'([a-z0-9]+(?:\.[a-z0-9]+)*)'/g))
      out.add(m[1]);
  }
  return out;
}

function unmappedSymbols() {
  const src = readFileSync(join(ROOT, 'lib/icons/sfToLucide.ts'), 'utf8');
  const mapped = new Set([
    ...[...src.matchAll(/^\s+'([^']+)':\s*(?:Lucide\.|AppleMark)/gm)].map((m) => m[1]),
    ...[...src.matchAll(/^\s+([A-Za-z][\w.]*):\s*(?:Lucide\.|AppleMark)/gm)].map((m) => m[1]),
  ]);
  const used = new Map(); // symbol -> first file that names it
  const PATTERNS = [
    /systemName=['"]([a-z0-9._]+)['"]/g,
    /systemImage=['"]([a-z0-9._]+)['"]/g,
    // `sfSymbol:` alongside the props, because a destination list holds its symbol as a field
    // and hands it over as `systemName={destination.sfSymbol}` — a member access on a loop
    // variable, which no amount of looking at the prop can resolve. Five of the tab bar's icons
    // were drawing as bare circles on the Tab Bar screen while the bar beside them drew the real
    // glyphs, because the bar renders the lucide component in the same record and only the list
    // goes through the symbol map.
    /(?:systemName|systemImage|sfSymbol):\s*['"]([a-z0-9._]+)['"]/g,
    // Single-word names too, not just dotted ones: `icon: 'ladybug'` slipped through a
    // pattern that required a dot, and it is exactly the kind of symbol nobody thinks to check.
    /\bicon:\s*['"]([a-z0-9]+(?:\.[a-z0-9]+)*)['"],/g,
    // What the Android twins themselves name. Without this every symbol a hand-written twin
    // asks for went unchecked, which is backwards: the twins are the Android code.
    /<SfIcon[^>]*\sname=['"]([a-z0-9]+(?:\.[a-z0-9]+)*)['"]/g,
    // Ternaries, capturing the BRANCHES and not the condition. `name={s === 'thinking' ? 'a'
    // : 'b'}` reads its first quoted string as a symbol otherwise, and 'thinking' is a state
    // comparison. Matching around the `?` and `:` is what tells a value from a test.
    /(?:name|systemName|systemImage)=\{[^}]*\?\s*['"]([a-z0-9]+(?:\.[a-z0-9]+)*)['"]\s*:\s*['"]([a-z0-9]+(?:\.[a-z0-9]+)*)['"]/g,
  ];
  for (const dir of ['app', 'components', 'lib', 'hooks']) {
    for (const file of walk(join(ROOT, dir))) {
      // `useQuickActions.ts` has `icon: 'add'`, which is an expo-quick-actions name for the
      // iOS home-screen shortcut, not an SF Symbol this map has any business knowing.
      if (file.endsWith('useQuickActions.ts')) continue;
      const text = readFileSync(file, 'utf8');
      for (const re of PATTERNS)
        for (const m of text.matchAll(re))
          // A ternary pattern captures both branches, so take every group it filled.
          for (const sym of m.slice(1))
            if (sym && !used.has(sym)) used.set(sym, relative(ROOT, file));
      for (const sym of symbolsFromLookupMaps(text))
        if (!used.has(sym)) used.set(sym, relative(ROOT, file));
    }
  }
  return [...used].filter(([sym]) => !mapped.has(sym));
}

const unmapped = unmappedSymbols();
if (unmapped.length) {
  console.log(`check-android-twins: ${unmapped.length} SF Symbol(s) have no Android icon\n`);
  for (const [sym, file] of unmapped) console.log(`  ${sym.padEnd(38)} ${file}`);
  console.log('\n  Add them to lib/icons/sfToLucide.ts. Unmapped they draw a dot.\n');
}

const drift = exportDrift();
if (drift.length) {
  console.log(`check-android-twins: ${drift.length} twin(s) export less than the file they replace\n`);
  for (const d of drift) console.log(`  ${d.twin}\n      missing: ${d.missing.join(', ')}`);
  console.log('');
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
  process.exit(unmapped.length || drift.length ? 1 : 0);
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
