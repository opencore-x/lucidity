import { execFileSync } from 'node:child_process';
import { cp, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { digest, kitFiles, kitInputs, materializeLibraries, writeLaunchers } from './kit.mjs';

const { values } = parseArgs({ options: Object.fromEntries(['installer', 'package', 'node', 'git', 'output'].map(name => [name, { type: 'string' }])) });
if (Object.values(values).length !== 5 || Object.values(values).some(value => !value))
  throw Error('Usage: node scripts/windows-test/package.mjs --installer DIRECTORY --package DIRECTORY --node PORTABLE_NODE_DIRECTORY --git PORTABLE_GIT_DIRECTORY --output NEW_DIRECTORY');
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Assemble and verify this kit on Windows x64');
const inputs = await kitInputs(resolve(values.installer), resolve(values.package));
const output = resolve(values.output);
const nodeDirectory = resolve(values.node), gitDirectory = resolve(values.git);
for (const input of [nodeDirectory, gitDirectory, resolve(values.installer), resolve(values.package)]) {
  const relation = relative(input, output);
  if (!relation || (!isAbsolute(relation) && relation !== '..' && !relation.startsWith(`..${sep}`)))
    throw Error('Output must be outside the input directories');
}
const node = join(nodeDirectory, 'node.exe'), npm = join(nodeDirectory, 'node_modules/npm/bin/npm-cli.js');
const run = (command, args, options = {}) => execFileSync(command, args, { encoding: 'utf8', timeout: 30_000, windowsHide: true, ...options });
const version = run(node, ['--version']).trim();
if (!/^v22\./.test(version) || run(node, ['-p', 'process.platform+"/"+process.arch']).trim() !== 'win32/x64')
  throw Error('Supply a clean portable Node 22 Windows x64 distribution');
await readFile(join(nodeDirectory, 'LICENSE'));
await readFile(npm);
await kitFiles(gitDirectory);
const gitVersion = run(join(gitDirectory, 'cmd/git.exe'), ['--version']).trim();
if (!/^git version /.test(gitVersion)) throw Error('Supply a clean portable Git/MinGit distribution');
await mkdir(dirname(output), { recursive: true });
// Reserve the destination exclusively. No existing test folder is overwritten.
await mkdir(output);
const scratch = await mkdtemp(join(dirname(output), '.lucidity-kit-'));
const staging = join(scratch, 'payload');
let complete = false;
try {
  await mkdir(join(staging, 'tools/node'), { recursive: true });
  await copyFile(node, join(staging, 'tools/node/node.exe'));
  await copyFile(join(nodeDirectory, 'LICENSE'), join(staging, 'tools/node/LICENSE'));
  await cp(gitDirectory, join(staging, 'tools/git'), { recursive: true, errorOnExist: true, force: false });
  await copyFile(inputs.installer, join(staging, basename(inputs.installer)));
  const archive = join(scratch, basename(inputs.archive));
  await copyFile(inputs.archive, archive);
  if (await digest(join(staging, basename(inputs.installer)), 'sha512', 'base64') !== inputs.installerHash
    || `sha512-${await digest(archive, 'sha512', 'base64')}` !== inputs.archiveHash)
    throw Error('Build artifact changed while copying');
  // Ignore the build account's npm settings/tokens and never run package scripts.
  const user = join(scratch, 'user.npmrc'), global = join(scratch, 'global.npmrc');
  await writeFile(user, ''); await writeFile(global, '');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key) && !/^NODE_OPTIONS$/i.test(key)));
  await mkdir(join(staging, 'runtime'));
  run(node, [npm, 'install', '--prefix', join(staging, 'runtime'), archive, '--ignore-scripts', '--install-links=false', '--include=optional',
    '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org/', `--userconfig=${user}`, `--globalconfig=${global}`, `--cache=${join(scratch, 'cache')}`],
  { cwd: scratch, env, timeout: 10 * 60_000, stdio: 'inherit' });
  await materializeLibraries(join(staging, 'runtime'));
  // The root npm bookkeeping contains build-machine paths. Dependencies retain
  // their licenses and lock; users run the installed CLI, not npm in this folder.
  for (const file of ['package.json', 'package-lock.json', 'node_modules/.package-lock.json'])
    await rm(join(staging, 'runtime', file), { force: true });
  await writeLaunchers(staging, basename(inputs.installer));
  await copyFile(new URL('./check-installation.mjs', import.meta.url), join(staging, 'check-installation.mjs'));
  const files = {};
  for (const file of await kitFiles(staging)) files[file] = await digest(join(staging, file));
  await writeFile(join(staging, 'kit.json'), JSON.stringify({ schema: 1, purpose: 'private-test', ...Object.fromEntries(
    ['commit', 'tree', 'desktopVersion', 'agentVersion'].map(key => [key, inputs[key]])), nodeVersion: version, gitVersion, files }, null, 2));
  // Run after moving the installed dependencies, so build-directory junctions
  // and npm links cannot make an unusable kit appear healthy.
  const relocated = join(scratch, 'relocated kit');
  await rename(staging, relocated);
  run(join(relocated, 'tools/node/node.exe'), [join(relocated, 'check-installation.mjs')], { timeout: 5 * 60_000, stdio: 'inherit' });
  for (const file of await readdir(relocated)) await rename(join(relocated, file), join(output, file));
  complete = true;
  console.log(`Private test kit: ${output}\nNo account was signed in and no service was installed.`);
} finally {
  await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  if (!complete) await rm(output, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
