import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function load(path: string, require: (name: string) => unknown): any {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, require }
  );
  return exports;
}

// Every font asset stands in as its own export name.
const fonts = load('./fonts.ts', () => new Proxy({}, { get: (_, name) => name }));

const header = (OS: 'ios' | 'android') =>
  load('./headerConfig.ts', (name) =>
    name === './fonts' ? fonts : { Platform: { OS, Version: OS === 'ios' ? '26.0' : 36 } }
  ).LARGE_TITLE_SCREEN_OPTIONS;

test('Android headers use a font name that expo-font registered', () => {
  for (const style of [header('android').headerTitleStyle, header('android').headerLargeTitleStyle])
    assert.ok(style.fontFamily in fonts.FONT_ASSETS, style.fontFamily);
});

test('iOS headers keep the PostScript name', () => {
  assert.equal(header('ios').headerTitleStyle.fontFamily, 'DMSans-Bold');
  assert.equal(header('ios').headerLargeTitleStyle.fontFamily, 'DMSans-Bold');
});

const universal = (OS: 'ios' | 'android') =>
  load('./ui/universalFont.ts', (name) => (name === '../fonts' ? fonts : { Platform: { OS } }))
    .UNIVERSAL_FONT;

test('the universal @expo/ui font is named the way each platform looks it up', () => {
  assert.equal(universal('ios'), 'DMSans-Regular');
  assert.ok(universal('android') in fonts.FONT_ASSETS, universal('android'));
});

test('no screen hardcodes a PostScript name, which Android cannot resolve', () => {
  for (const root of ['../app', '../components']) {
    const dir = fileURLToPath(new URL(root, import.meta.url));
    for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (/\.tsx?$/.test(file))
        assert.doesNotMatch(readFileSync(join(dir, file), 'utf8'), /['"]DMSans-/, file);
    }
  }
});
