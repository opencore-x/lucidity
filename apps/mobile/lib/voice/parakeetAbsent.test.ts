import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function load(path: string, modules: Record<string, unknown>): any {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      exports,
      require: (name: string) => {
        assert.ok(name in modules, `Unexpected dependency: ${name}`);
        return modules[name];
      },
    }
  );
  return exports;
}

// The real module entry, in a binary that has no ParakeetStt module.
const entry = () =>
  load('../../modules/parakeet-stt/index.ts', {
    expo: {
      requireOptionalNativeModule: () => null,
      requireNativeModule: () => {
        throw new Error("Cannot find native module 'ParakeetStt'");
      },
    },
    './src/ParakeetStt.types': {},
  });

test('loading the speech module without its native half does not throw', () => {
  assert.equal(entry().default, null);
});

test('the engine reports itself unavailable and its cleanup calls are safe', async () => {
  const { ParakeetStt } = load('./stt/parakeetStt.ts', { '@/modules/parakeet-stt': entry() });
  const engine = new ParakeetStt();
  assert.equal(await engine.isAvailable(), false);
  assert.equal(await engine.prewarm(), false);
  await assert.rejects(engine.start({ onFinal() {} }), /native rebuild/);
  await engine.stop();
  await engine.abort();
  await engine.dispose();
});

test('installing says why, and removing still clears the installed marker', async () => {
  const deleted: string[] = [];
  const model = load('./parakeetModel.ts', {
    '@/modules/parakeet-stt': entry(),
    'expo-file-system/legacy': {
      documentDirectory: 'file:///documents/',
      deleteAsync: async (path: string) => deleted.push(path),
    },
  });
  await assert.rejects(model.installParakeet(() => {}), /native rebuild/);
  await model.removeParakeet();
  assert.deepEqual(deleted, ['file:///documents/voice-models/parakeet-unified.installed']);
});
