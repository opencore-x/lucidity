import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  mkdtempSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readdirSync,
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
  'ThreadReadParams',
  'ThreadReadResponse',
  'TurnStartParams',
  'TurnSteerParams',
  'TurnInterruptParams',
  'ModelListResponse',
  'AgentMessageDeltaNotification',
  'ReviewStartParams',
  'ThreadSetNameParams',
  'GetAccountRateLimitsResponse',
  'SkillsListResponse',
];
const check = process.argv.includes('--check');
const seen = new Set();
const expectedFiles = new Set();
function typeFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? typeFiles(join(dir, entry.name))
      : entry.name.endsWith('.ts')
        ? [join(dir, entry.name)]
        : [],
  );
}
function copy(path) {
  if (seen.has(path)) return;
  seen.add(path);
  const source = readFileSync(path, 'utf8');
  const normalized = source.replace(/from "(\.[^"]+)"/g, (_, specifier) => {
    copy(resolve(dirname(path), specifier + '.ts'));
    return `from "${specifier}.js"`;
  });
  const output = join(target, relative(generated, path));
  expectedFiles.add(output);
  if (check) {
    if (readFileSync(output, 'utf8') !== normalized)
      throw new Error(
        `Protocol drift: ${output}. Regenerate with the pinned Codex runtime.`,
      );
  } else {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, normalized);
  }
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
    { stdio: 'inherit', timeout: 30_000 },
  );
  for (const name of roots) copy(join(generated, 'v2', name + '.ts'));
  for (const file of typeFiles(target)) {
    if (!expectedFiles.has(file)) {
      if (check) throw new Error(`Stale generated protocol file: ${file}`);
      rmSync(file);
    }
  }
  console.log(
    `${check ? 'Verified' : 'Generated'} ${seen.size} protocol types from the pinned @openai/codex runtime.`,
  );
} finally {
  rmSync(generated, { recursive: true, force: true });
}
