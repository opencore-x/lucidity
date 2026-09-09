import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  mkdtempSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const generated = mkdtempSync(join(tmpdir(), 'lucidity-codex-protocol-'));
const target = join(root, 'src/executor/codexProtocol');
const roots = [
  'ThreadStartParams',
  'ThreadResumeParams',
  'TurnStartParams',
  'TurnSteerParams',
  'TurnInterruptParams',
  'ModelListResponse',
  'AgentMessageDeltaNotification',
];
const seen = new Set();
function copy(path) {
  if (seen.has(path)) return;
  seen.add(path);
  const source = readFileSync(path, 'utf8');
  const normalized = source.replace(/from "(\.[^"]+)"/g, (_, specifier) => {
    copy(resolve(dirname(path), specifier + '.ts'));
    return `from "${specifier}.js"`;
  });
  const output = join(target, relative(generated, path));
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, normalized);
}
try {
  execFileSync(
    process.execPath,
    [
      require.resolve('@openai/codex/bin/codex.js'),
      'app-server',
      'generate-ts',
      '--out',
      generated,
    ],
    { stdio: 'inherit' },
  );
  for (const name of roots) copy(join(generated, 'v2', name + '.ts'));
  console.log(
    `Generated ${seen.size} protocol types from the pinned @openai/codex runtime.`,
  );
} finally {
  rmSync(generated, { recursive: true, force: true });
}
