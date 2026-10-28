#!/usr/bin/env node
/** Audit Android resolution, missing exports/icons and shared SwiftUI fallback coverage.
 * Fallback coverage requires native acceptance; a missing twin alone is not a broken screen.
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import ts from 'typescript';

const rootArg = process.argv.indexOf('--root');
const ROOT = rootArg >= 0 ? resolve(process.argv[rootArg + 1]) : resolve(import.meta.dirname, '..');
const EXTS = ['.android.tsx', '.android.ts', '.native.tsx', '.native.ts', '.tsx', '.ts', '.jsx', '.js'];
const IMPORT_RE = /(?:from\s+|import\s*\(|require\s*\(\s*)['"]([^'"]+)['"]/g;

const byRoute = process.argv.includes('--routes');

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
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
  if (/\.[jt]sx?$/.test(base) && existsSync(base)) return base;
  for (const ext of EXTS) if (existsSync(base + ext)) return base + ext;
  for (const ext of EXTS)
    if (existsSync(join(base, 'index' + ext))) return join(base, 'index' + ext);
  return null;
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
  if (/export\s+default\b/.test(src)) names.add('default');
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


const routes = [...new Set(walk(join(ROOT, 'app'))
  .filter((file) => !/\.(ios|web)\.[jt]sx?$/.test(file))
  .map((file) => resolveImport('./' + file.slice(file.lastIndexOf('/') + 1).replace(/\.[jt]sx?$/, ''), file) ?? file))];
const fallback = new Map();
const unsupported = new Map();
const partial = new Map();
const seen = new Set();
const modules = new Map();
const shim = join(ROOT, 'shims/swift-ui/index.tsx');
const supported = existsSync(shim) ? exportsOf(shim) : new Set();
// These exports exist, but currently display content without implementing their native action.
const incomplete = new Set(['ColorPicker', 'DatePicker', 'Stepper', 'ShareLink', 'Link', 'Alert', 'ConfirmationDialog']);

function swiftImports(src, file) {
  const ast = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = [];
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== '@expo/ui/swift-ui') continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    if (clause.name) names.push('default');
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const item of clause.namedBindings.elements) {
        if (!item.isTypeOnly) names.push((item.propertyName ?? item.name).text);
      }
    } else if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
      const namespace = clause.namedBindings.name.text;
      function visit(node) {
        if (ts.isPropertyAccessExpression(node) && node.expression.getText(ast) === namespace) names.push(node.name.text);
        ts.forEachChild(node, visit);
      }
      visit(ast);
    }
  }
  return names;
}

function visit(file, route) {
  if (seen.has(file + '|' + route)) return;
  seen.add(file + '|' + route);
  let module = modules.get(file);
  if (!module) {
    const src = readFileSync(file, 'utf8');
    module = { names: swiftImports(src, file), imports: [...src.matchAll(IMPORT_RE)].map((match) => resolveImport(match[1], file)).filter(Boolean) };
    modules.set(file, module);
  }
  const names = module.names;
  if (names.length) {
    if (!fallback.has(file)) fallback.set(file, new Set());
    fallback.get(file).add(route);
    const missing = names.filter((name) => !supported.has(name));
    if (missing.length) unsupported.set(file, [...new Set(missing)]);
    const limited = names.filter((name) => incomplete.has(name));
    if (limited.length) partial.set(file, [...new Set(limited)]);
  }
  for (const target of module.imports) {
    // Follow the actual twin too: it can import shared modules that use the fallback.
    if (target) visit(target, route);
  }
}
for (const route of routes) visit(route, relative(ROOT, route));

if (unsupported.size) {
  console.log(`check-android-twins: ${unsupported.size} module(s) import unsupported Android fallback exports`);
  for (const [file, names] of unsupported) console.log(`  ${relative(ROOT, file)}: ${names.join(', ')}`);
}
if (partial.size) {
  console.log(`check-android-twins: ${partial.size} module(s) import fallback controls with incomplete interactions (audit use sites)`);
  for (const [file, names] of partial) console.log(`  ${relative(ROOT, file)}: ${names.join(', ')}`);
}
console.log(`check-android-twins: ${fallback.size} module(s) use the Android SwiftUI fallback; native acceptance is outside this static check`);
if (byRoute) {
  const routeMap = new Map();
  for (const [file, reached] of fallback) for (const route of reached) {
    if (!routeMap.has(route)) routeMap.set(route, []);
    routeMap.get(route).push(relative(ROOT, file));
  }
  for (const [route, files] of [...routeMap].sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`  ${route} (${files.length})`);
    for (const file of files.sort()) console.log(`      ${file}`);
  }
} else {
  for (const [file, reached] of [...fallback].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))) {
    console.log(`  ${String(reached.size).padStart(3)} route(s)  ${relative(ROOT, file)}`);
  }
  console.log('  These are fallback dependencies, not confirmed blank screens. Use --routes for reachability.');
}
console.log('  Static coverage does not establish rendering, navigation or modifier behavior.');
process.exitCode = unmapped.length || drift.length || unsupported.size ? 1 : 0;
