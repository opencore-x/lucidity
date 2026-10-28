import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-android-twins.mjs', import.meta.url));
function audit(files, flags = []) {
  const root = mkdtempSync(join(tmpdir(), 'android-parity-'));
  try {
    for (const [file, source] of Object.entries({
      'lib/icons/sfToLucide.ts': "const MAP = {\n bell: Lucide.Bell,\n};",
      'shims/swift-ui/index.tsx': 'export function Text() {}\nexport function DatePicker() {}',
      ...files,
    })) {
      const path = join(root, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
    }
    return spawnSync(process.execPath, [script, '--root', root, ...flags], { encoding: 'utf8' });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('supported fallback imports are coverage warnings, not blank-screen failures', () => {
  const result = audit({ 'app/index.tsx': "import { Text, type Ghost } from '@expo/ui/swift-ui';" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1 module\(s\) use the Android SwiftUI fallback/);
  assert.doesNotMatch(result.stdout, /unsupported Android/);
});

test('Android twins are traversed and route coverage excludes iOS-only implementations', () => {
  const result = audit({
    'app/index.tsx': "export { default } from '../components/Card';",
    'components/Card.tsx': "import { MissingIOSView } from '@expo/ui/swift-ui'; export default function Card() {}",
    'components/Card.android.tsx': "export { default } from './Shared';",
    'components/Shared.tsx': "import { MissingView as View } from '@expo/ui/swift-ui'; export default function Shared() {}",
  }, ['--routes']);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Shared.tsx: MissingView/);
  assert.doesNotMatch(result.stdout, /MissingIOSView/);
  assert.match(result.stdout, /app\/index.tsx/);
});

test('namespace imports and default export drift remain actionable failures', () => {
  const result = audit({
    'app/index.tsx': "import * as UI from '@expo/ui/swift-ui'; const x = UI.NotSupported;",
    'components/Card.tsx': 'export default function Card() {}',
    'components/Card.android.tsx': 'export function Card() {}',
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /NotSupported/);
  assert.match(result.stdout, /missing: default/);
});

test('unmapped icons fail while incomplete fallback interactions stay explicitly visible', () => {
  const result = audit({
    'app/index.tsx': "import { DatePicker } from '@expo/ui/swift-ui'; const icon = <Image systemName='unknown.symbol' />;",
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /unknown.symbol/);
  assert.match(result.stdout, /incomplete interactions/);
  assert.match(result.stdout, /DatePicker/);
});
