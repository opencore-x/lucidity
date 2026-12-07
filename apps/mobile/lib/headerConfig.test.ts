import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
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
