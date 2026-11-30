import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';

export const runtimeLibraries = ['shared', 'decisions', 'runtime', 'notes', 'mcp-server'];
const sourceFile = /\.(?:map|[cm]?tsx?|swift)$/i;
const testFile = /\.(?:test|spec|integration)\.[cm]?[jt]s$/i;
const notices = /^(?:LICENSE|COPYING|NOTICE|ATTRIBUTION)(?:[.-]|$)/i;
const sourceMap = /(?:\r?\n)?^[\t ]*\/\/[#@]\s*sourceMappingURL=[^\r\n]*$|\/\*[#@]\s*sourceMappingURL=[\s\S]*?\*\//gm;

// These paths are runtime inputs. Third-party packages are outside this filter.
export function runtimeFileAllowed(path) {
  return !path.split(/[\\/]/).some(part => ['src', 'native', '__tests__', '__fixtures__', '.gitignore'].includes(part))
    && !sourceFile.test(path) && !testFile.test(path);
}

export function copyRuntimePackage(source, destination) {
  mkdirSync(destination, { recursive: true });
  const built = join(source, 'dist');
  cpSync(built, join(destination, 'dist'), {
    recursive: true,
    filter: path => runtimeFileAllowed(relative(built, path)),
  });
  const walk = (directory, visit) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path, visit);
      else if (entry.isFile()) visit(path);
    }
  };
  walk(join(destination, 'dist'), path => {
    if (/\.[cm]?js$/.test(path)) writeFileSync(path, readFileSync(path, 'utf8').replace(sourceMap, ''));
  });
  // tsc does not copy upstream licenses beside generated/vendored modules.
  walk(join(source, 'src'), path => {
    if (!notices.test(basename(path))) return;
    const target = join(destination, 'dist', relative(join(source, 'src'), path));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(path, target);
  });
  cpSync(join(source, 'LICENSE'), join(destination, 'LICENSE'));
}

export function tarListingPaths(listing) {
  return listing.split(/\r?\n/).filter(Boolean);
}

export function assertRuntimePackagePaths(paths) {
  for (const path of paths) {
    // External dependencies retain upstream source and licensing material.
    if (path.startsWith('node_modules/')) continue;
    const match = path.match(/^vendor\/([^/]+)\/(.*)$/);
    if (match && runtimeLibraries.includes(match[1]) && match[2].startsWith('vendor/')) continue;
    const ownPath = match && runtimeLibraries.includes(match[1]) ? match[2] : path;
    assert.ok(runtimeFileAllowed(ownPath), `Archive contains Lucidity source/test/map: ${path}`);
  }
}

export function runtimeManifest(manifest) {
  const result = { ...manifest };
  delete result.types;
  delete result.typings;
  const withoutTypes = value => typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'types').map(([key, child]) => [key, withoutTypes(child)]))
    : value;
  if (result.exports) result.exports = withoutTypes(result.exports);
  return result;
}
