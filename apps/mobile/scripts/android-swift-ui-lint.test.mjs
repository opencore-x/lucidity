import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { ESLint } = createRequire(join(root, 'package.json'))('eslint');

async function restricted(file, code) {
  const [result] = await new ESLint({ cwd: root }).lintText(`${code}\n`, {
    filePath: join(root, file),
  });
  return result.messages.filter((m) => m.ruleId === '@typescript-eslint/no-restricted-imports').length;
}

test('Android files cannot import SwiftUI views, and iOS files still can', async () => {
  const view = "import { Button } from '@expo/ui/swift-ui';\nexport { Button };";
  assert.equal(await restricted('components/native/Example.android.tsx', view), 1);
  assert.equal(await restricted('components/native/Example.android.ts', view), 1);
  assert.equal(await restricted('components/native/Example.tsx', view), 0);
  const subpath = "export { Button } from '@expo/ui/swift-ui/Button';";
  assert.equal(await restricted('components/native/Example.android.tsx', subpath), 1);
});

test('Android files may use SwiftUI types and the shared modifier builders', async () => {
  const allowed = [
    "import type { TextField } from '@expo/ui/swift-ui';\nexport type Field = typeof TextField;",
    "import { padding } from '@expo/ui/swift-ui/modifiers';\nexport { padding };",
    "import { Column } from '@expo/ui/jetpack-compose';\nexport { Column };",
  ];
  for (const code of allowed)
    assert.equal(await restricted('components/native/Example.android.tsx', code), 0, code);
});
