import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

test('hosted signing does not access a block-scoped binding before its declaration', () => {
  const file = fileURLToPath(new URL('./hosted-signing.mts', import.meta.url));
  // Check local bindings without loading the native packaging dependencies.
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    noResolve: true,
    noLib: true,
    types: [],
  });
  const source = program.getSourceFile(file);
  assert(source, 'Expected the hosted signing entry point');
  const usedBeforeDeclaration = 2448;
  const diagnostics = program.getSemanticDiagnostics(source)
    .filter(diagnostic => diagnostic.code === usedBeforeDeclaration)
    .map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
  assert.deepEqual(diagnostics, []);
});
