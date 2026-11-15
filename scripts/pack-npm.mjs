import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { lockNpmPackage } from './lock-npm.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const managed = process.argv.includes('--managed');
if (process.argv.slice(2).some((arg) => arg !== '--managed')) throw new Error('Usage: npm run pack:npm -- [--managed]');
const output = join(root, managed ? 'dist/npm-managed' : 'dist/npm');
const staging = mkdtempSync(join(tmpdir(), 'lucidity-npm-'));
const npm = process.env.npm_execpath;
if (!npm?.endsWith('npm-cli.js')) throw new Error('Run this script with npm run pack:npm.');
const semver = createRequire(npm)('semver');
const internalPaths = ['packages/shared', 'packages/decisions', 'packages/runtime', 'packages/notes', 'packages/mcp-server'];
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const sourceIdentity = () => {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  return { commit: git('rev-parse', 'HEAD'), tree: git('rev-parse', 'HEAD^{tree}'), dirty: Boolean(git('status', '--porcelain')) };
};
const source = sourceIdentity();
const internal = internalPaths.map((path) => ({ path, ...readJson(join(root, path, 'package.json')) }));
const versions = Object.fromEntries(internal.map((pkg) => [pkg.name, pkg.version]));
const vendorPath = (name) => `vendor/${name.split('/').at(-1)}`;

function run(args, cwd, capture = false) {
  return execFileSync(process.execPath, [npm, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    env: { ...process.env, npm_config_update_notifier: 'false', npm_config_cache: join(staging, '.npm-cache') },
  });
}

function dependencies(pkg) {
  return Object.fromEntries(Object.entries(pkg.dependencies ?? {}).map(([name, version]) => {
    if (version.startsWith('workspace:')) {
      if (!versions[name]) throw new Error(`Missing bundled workspace: ${name}`);
      return [name, versions[name]];
    }
    return [name, version];
  }));
}

// Copy only built code, corresponding source, and documentation. Never package
// the workspace root, local configuration, environment files, or test fixtures.
function copyPackage(path, destination) {
  mkdirSync(destination, { recursive: true });
  for (const directory of ['dist', 'src']) {
    cpSync(join(root, path, directory), join(destination, directory), {
      recursive: true,
      filter: (source) => basename(source) !== '.gitignore'
        && !/\.(?:test|spec)\.[cm]?[jt]s(?:\.map)?$/.test(source)
        && !/\.(?:test|spec)\.d\.ts(?:\.map)?$/.test(source)
        && !['__tests__', '__fixtures__'].includes(basename(source)),
    });
  }
  const license = existsSync(join(root, path, 'LICENSE')) ? join(root, path, 'LICENSE') : join(root, 'apps/daemon/LICENSE');
  cpSync(license, join(destination, 'LICENSE'));
  if (existsSync(join(root, path, 'README.md'))) cpSync(join(root, path, 'README.md'), join(destination, 'README.md'));
}

// MCP's Zod 3 stays private to that library. Node's package imports map lets
// its copied source and compiled code address the vendored version explicitly.
function usePrivateZod(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) usePrivateZod(path);
    else if (/\.(?:[cm]?[jt]s|map)$/.test(entry.name)) {
      const source = readFileSync(path, 'utf8');
      writeFileSync(path, source.replace(/(\bfrom\s*['"])zod(['"])/g, '$1#lucidity-zod$2'));
    }
  }
}

try {
  mkdirSync(output, { recursive: true });
  for (const path of [...internalPaths, 'apps/daemon']) run(['run', 'build', '--prefix', path], root);

  const external = {};
  const nested = [];
  for (const pkg of [...internal, readJson(join(root, 'apps/daemon/package.json'))]) {
    for (const [name, version] of Object.entries(dependencies(pkg))) {
      if (versions[name]) continue;
      if (!semver.validRange(version)) throw new Error(`Unsupported dependency range ${name}: ${version}`);
      if (external[name] && !semver.intersects(external[name], version)) {
        // The MCP server still uses Zod 3 while the app/runtime use Zod 4.
        // Keep its dependency-free JavaScript package private; never package a
        // platform-specific dependency or guess at a future conflicting range.
        if (name !== 'zod' || !pkg.path) throw new Error(`Conflicting external dependency ${name}: ${external[name]} / ${version}`);
        const dependencyPath = createRequire(join(root, pkg.path, 'package.json')).resolve(`${name}/package.json`);
        const dependency = readJson(dependencyPath);
        if (Object.keys(dependency.dependencies ?? {}).length || Object.keys(dependency.optionalDependencies ?? {}).length || !semver.satisfies(dependency.version, version)) {
          throw new Error(`Cannot safely bundle ${name} for ${pkg.name}`);
        }
        nested.push({ owner: pkg.name, name, path: dirname(dependencyPath) });
        continue;
      }
      if (!external[name]) external[name] = version;
      else if (external[name] !== version) external[name] += ` ${version}`;
    }
  }

  const destination = join(staging, 'lucidity');
  copyPackage('apps/daemon', destination);
  const speechHelper = 'dist/assets/speech/lucidity-speech';
  const hasSpeechHelper = existsSync(join(destination, speechHelper));
  if (hasSpeechHelper) {
    // Ship the corresponding source, pinned dependency and notices with the binary.
    const speech = join(root, 'apps/daemon/native/speech');
    const source = join(destination, 'native/speech');
    mkdirSync(source, { recursive: true });
    for (const name of ['Package.swift', 'Package.resolved', 'Sources']) {
      cpSync(join(speech, name), join(source, name), { recursive: true });
    }
    const dependency = join(speech, '.build/checkouts/FluidAudio');
    const notices = join(destination, 'dist/assets/speech/licenses/FluidAudio');
    mkdirSync(notices, { recursive: true });
    for (const name of ['LICENSE', 'ThirdPartyLicenses']) {
      cpSync(join(dependency, name), join(notices, name), { recursive: true });
    }
  }
  cpSync(join(root, 'npm/bin'), join(destination, 'bin'), { recursive: true });
  cpSync(join(root, 'npm/README.md'), join(destination, 'README.md'));
  const publicManifest = readJson(join(root, 'npm/package.json'));
  const manifest = {
    ...publicManifest,
    ...(managed ? { lucidityUpdate: { protocol: 1, stateEpoch: 1 } } : {}),
    files: [...publicManifest.files, 'npm-shrinkwrap.json', 'vendor', ...(hasSpeechHelper ? ['native'] : [])],
    dependencies: { ...external, ...Object.fromEntries(internal.map((pkg) => [pkg.name, `file:${vendorPath(pkg.name)}`])) },
  };
  writeJson(join(destination, 'package.json'), manifest);
  // Ship private libraries as local file dependencies. npm's global bundle
  // loader loses optional-dependency flags and installs foreign-OS binaries.
  // Normal file links avoid that loader; the public manifest owns dependencies
  // so npm installs the pinned providers for the consumer's OS.
  for (const pkg of internal) {
    const bundled = join(destination, vendorPath(pkg.name));
    copyPackage(pkg.path, bundled);
    const { path, scripts, devDependencies, ...packageManifest } = pkg;
    writeJson(join(bundled, 'package.json'), {
      ...packageManifest,
      dependencies: {},
      files: ['dist', 'src', 'vendor', 'LICENSE', 'README.md'],
    });
  }
  for (const dependency of nested) {
    const owner = join(destination, vendorPath(dependency.owner));
    cpSync(dependency.path, join(owner, 'vendor', dependency.name), { recursive: true });
    const path = join(owner, 'package.json');
    const ownerManifest = readJson(path);
    writeJson(path, { ...ownerManifest, imports: { ...ownerManifest.imports, '#lucidity-zod': './vendor/zod/index.js' } });
    usePrivateZod(join(owner, 'dist'));
    usePrivateZod(join(owner, 'src'));
  }
  lockNpmPackage(destination, npm, staging);
  const [archive] = JSON.parse(run(['pack', '--ignore-scripts', '--json', '--pack-destination', output], destination, true));
  const paths = archive.files.map((file) => file.path);
  for (const name of Object.keys(versions)) {
    if (!paths.includes(`${vendorPath(name)}/dist/index.js`)) throw new Error(`Archive is missing ${name}`);
  }
  for (const required of ['npm-shrinkwrap.json', 'bin/lucidity.js', 'bin/mcp.js', 'dist/index.js', 'dist/updateService.js', 'dist/assets/lucid-icon.png', 'dist/skills/install.js', 'dist/skills/lucidity/SKILL.md', 'dist/skills/lucidity-task-handoff/SKILL.md', 'dist/skills/lucidity-automations/SKILL.md', 'vendor/runtime/dist/persona/lucid.md']) {
    if (!paths.includes(required)) throw new Error(`Archive is missing ${required}`);
  }
  if (hasSpeechHelper) {
    for (const required of [speechHelper, 'native/speech/Sources/lucidity-speech/Speech.swift', 'native/speech/Package.resolved', 'dist/assets/speech/licenses/FluidAudio/LICENSE']) {
      if (!paths.includes(required)) throw new Error(`Archive is missing ${required}`);
    }
  }
  if (paths.some((path) => /(^|\/)(\.npmrc|\.env(?:\..*)?|\.git)(\/|$)/.test(path))) {
    throw new Error('Archive contains local configuration');
  }
  if (paths.some((path) => path.includes('node_modules/'))) throw new Error('Archive must not contain an npm bundle');
  if (JSON.stringify(sourceIdentity()) !== JSON.stringify(source)) throw new Error('Source changed during packaging; rebuild before distributing');
  writeJson(join(output, 'pack-report.json'), { ...archive, source });
  console.log(`\nPackage: ${join(output, archive.filename)}\nFiles: ${archive.entryCount}\nPacked bytes: ${archive.size}`);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
