import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(await readFile(join(root, 'kit.json'), 'utf8'));
assert.equal(process.platform, 'win32', 'Use this kit on Windows');
assert.equal(process.arch, 'x64', 'Use the x64 runtime');
for (const [file, expected] of Object.entries(manifest.files)) {
  assert.ok(!file.includes('\\') && file.split('/').every(part => part && part !== '.' && part !== '..') && !file.includes(':'), 'Invalid kit manifest path');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(join(root, file))) hash.update(chunk);
  assert.equal(hash.digest('hex'), expected, `Changed or missing kit file: ${file}`);
}
const cli = join(root, 'runtime/node_modules/@opencorelabs/lucidity/bin/lucidity.js');
const options = { cwd: root, encoding: 'utf8', timeout: 30_000, windowsHide: true };
assert.equal(resolve(process.execPath).toLowerCase(), resolve(root, 'tools/node/node.exe').toLowerCase());
assert.equal(execFileSync(process.execPath, [cli, '--version'], options).trim(), manifest.agentVersion);
assert.match(execFileSync(process.execPath, [cli, '--help'], options), /Open guided computer setup/);
const updateHelp = spawnSync(process.execPath, [cli, 'updates', 'unknown', 'unused.json'], options);
assert.equal(updateHelp.status, 1);
assert.match(updateHelp.stderr, /Usage: lucidity updates prepare\|setup\|install\|migrate\|run\|status/);
const require = createRequire(cli);
const runtime = await import(pathToFileURL(require.resolve('@lucidity/runtime')).href);
assert.match(runtime.loadDefaultPersona(), /Lucid/);
assert.match(execFileSync(process.execPath, [join(root, 'runtime/node_modules/@openai/codex/bin/codex.js'), '--version'], options), /codex/i);
assert.match(execFileSync(join(root, 'tools/git/cmd/git.exe'), ['--version'], options), /^git version/);
console.log(`Private test kit checks passed. Source: ${manifest.commit}\nSign-in and a real coding task still need testing.`);
