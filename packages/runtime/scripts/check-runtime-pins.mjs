/** No inference or login: verify the exact packages and native binaries CI will ship. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const dependencies = json(join(root, 'package.json')).dependencies;
const semver = /^\d+\.\d+\.\d+$/;
function check(name, entry, source, constant) {
  const pinned = dependencies[name];
  assert.match(pinned, semver, `${name} must use an exact version`);
  const manifest = json(join(dirname(require.resolve(entry)), 'package.json'));
  assert.equal(
    manifest.version,
    pinned,
    `${name} installed version differs from its pin`,
  );
  const declared = readFileSync(join(root, source), 'utf8').match(
    new RegExp(`${constant} = '([^']+)'`),
  )?.[1];
  assert.equal(declared, pinned, `${constant} is stale`);
  return manifest;
}
const claude = check(
  '@anthropic-ai/claude-agent-sdk',
  '@anthropic-ai/claude-agent-sdk',
  'src/executor/claudeAgent.ts',
  'CLAUDE_AGENT_SDK_VERSION',
);
// Codex exports its manifest, while the Claude SDK exports only its entry points.
const codexPin = dependencies['@openai/codex'];
assert.match(codexPin, semver);
assert.equal(
  json(require.resolve('@openai/codex/package.json')).version,
  codexPin,
);
assert.ok(
  readFileSync(join(root, 'src/executor/codexRpc.ts'), 'utf8').includes(
    `CODEX_RUNTIME_VERSION = '${codexPin}'`,
  ),
);
const options = {
  encoding: 'utf8',
  timeout: 30_000,
  stdio: ['ignore', 'pipe', 'pipe'],
};
const codexVersion = execFileSync(
  process.execPath,
  [require.resolve('@openai/codex/bin/codex.js'), '--version'],
  options,
).trim();
assert.equal(codexVersion, `codex-cli ${codexPin}`);
const sdkRequire = createRequire(
  require.resolve('@anthropic-ai/claude-agent-sdk'),
);
const musl =
  process.platform === 'linux' &&
  !process.report.getReport().header.glibcVersionRuntime
    ? '-musl'
    : '';
const nativeName = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${musl}`;
const nativeManifest = sdkRequire.resolve(`${nativeName}/package.json`);
assert.equal(json(nativeManifest).version, claude.version);
assert.equal(claude.optionalDependencies[nativeName], claude.version);
const binary = join(
  dirname(nativeManifest),
  process.platform === 'win32' ? 'claude.exe' : 'claude',
);
const claudeVersion = execFileSync(binary, ['--version'], options).trim();
assert.equal(claudeVersion, `${claude.claudeCodeVersion} (Claude Code)`);
console.log(
  `Verified Claude SDK ${claude.version} / runtime ${claude.claudeCodeVersion}; Codex ${codexPin}.`,
);
execFileSync(
  process.execPath,
  [join(root, 'scripts/generate-codex-protocol.mjs'), '--check'],
  { stdio: 'inherit', timeout: 60_000 },
);
