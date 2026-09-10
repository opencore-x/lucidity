import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist/npm');
const staging = mkdtempSync(join(tmpdir(), 'lucidity-npm-'));
const npm = process.env.npm_execpath;
if (!npm?.endsWith('npm-cli.js')) throw new Error('Run this script with npm run pack:npm.');
const semver = createRequire(npm)('semver');
const internalPaths = ['packages/shared', 'packages/runtime', 'packages/notes', 'packages/mcp-server'];
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const internal = internalPaths.map((path) => ({ path, ...readJson(join(root, path, 'package.json')) }));
const versions = Object.fromEntries(internal.map((pkg) => [pkg.name, pkg.version]));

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
      filter: (source) => !/\.(?:test|spec)\.[cm]?[jt]s(?:\.map)?$/.test(source)
        && !/\.(?:test|spec)\.d\.ts(?:\.map)?$/.test(source)
        && !['__tests__', '__fixtures__'].includes(basename(source)),
    });
  }
  const license = existsSync(join(root, path, 'LICENSE')) ? join(root, path, 'LICENSE') : join(root, 'apps/daemon/LICENSE');
  cpSync(license, join(destination, 'LICENSE'));
  if (existsSync(join(root, path, 'README.md'))) cpSync(join(root, path, 'README.md'), join(destination, 'README.md'));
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
        // Keep its dependency-free JavaScript package nested; never bundle a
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
  cpSync(join(root, 'npm/bin'), join(destination, 'bin'), { recursive: true });
  cpSync(join(root, 'npm/README.md'), join(destination, 'README.md'));
  const manifest = {
    ...readJson(join(root, 'npm/package.json')),
    dependencies: { ...external, ...versions },
    bundleDependencies: Object.keys(versions),
  };
  writeJson(join(destination, 'package.json'), manifest);
  // Bundle only our private libraries. External dependencies are installed on the
  // consumer's OS, including the exact Claude/Codex optional native binaries.
  // Installing them while packing would bake the build machine's platform into
  // the bundled dependency tree and prevent a portable archive.
  for (const pkg of internal) {
    const bundled = join(destination, 'node_modules', pkg.name);
    copyPackage(pkg.path, bundled);
    const { path, scripts, devDependencies, ...packageManifest } = pkg;
    writeJson(join(bundled, 'package.json'), {
      ...packageManifest,
      // The public package owns external dependencies. npm treats dependency
      // edges from a bundled package as bundled too when a global installation
      // keeps them at this level. Leaving those edges here creates empty
      // directories instead of downloading the platform-specific packages.
      // Retain only dependencies whose bytes actually belong to the bundle.
      dependencies: Object.fromEntries(Object.entries(dependencies(pkg)).filter(([name]) =>
        versions[name] || nested.some((dependency) => dependency.owner === pkg.name && dependency.name === name))),
      files: ['dist', 'src', 'LICENSE', 'README.md'],
    });
  }
  for (const dependency of nested) {
    cpSync(dependency.path, join(destination, 'node_modules', dependency.owner, 'node_modules', dependency.name), { recursive: true });
  }
  const [archive] = JSON.parse(run(['pack', '--ignore-scripts', '--json', '--pack-destination', output], destination, true));
  const paths = archive.files.map((file) => file.path);
  for (const name of Object.keys(versions)) {
    if (!paths.includes(`node_modules/${name}/dist/index.js`)) throw new Error(`Archive is missing ${name}`);
  }
  for (const required of ['bin/lucidity.js', 'bin/mcp.js', 'dist/index.js', 'dist/assets/lucid-icon.png', 'node_modules/@lucidity/runtime/dist/persona/lucid.md']) {
    if (!paths.includes(required)) throw new Error(`Archive is missing ${required}`);
  }
  if (paths.some((path) => /(^|\/)(\.npmrc|\.env(?:\..*)?|\.git)(\/|$)/.test(path))) {
    throw new Error('Archive contains local configuration');
  }
  writeJson(join(output, 'pack-report.json'), archive);
  console.log(`\nPackage: ${join(output, archive.filename)}\nFiles: ${archive.entryCount}\nPacked bytes: ${archive.size}`);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
