import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function workspaces(root = process.cwd()) {
  return ['apps', 'packages'].flatMap((parent) => readdirSync(resolve(root, parent), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const path = `${parent}/${entry.name}`;
      try {
        const manifest = JSON.parse(readFileSync(resolve(root, path, 'package.json'), 'utf8'));
        return [{ path, name: manifest.name, dependencies: Object.keys({ ...manifest.dependencies,
          ...manifest.devDependencies, ...manifest.peerDependencies, ...manifest.optionalDependencies }) }];
      } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
      }
    }));
}

const docsOnly = (path) => /^(docs\/|\.claude\/|\.agents\/)/.test(path)
  || /(^|\/)(README|AGENTS|CLAUDE|CONTRIBUTING|CHANGELOG)\.md$/.test(path)
  || /^(apps|packages)\/[^/]+\/docs\//.test(path);

// These files are exercised by the unconditional CI scope/receipt guard tests.
export const isCiSelectionFile = (path) => [
  '.github/ci-scope.mjs', '.github/ci-scope.test.mjs',
  '.github/prerelease-policy.mjs', '.github/prerelease-policy.test.mjs',
  '.github/workflows/ci.yml',
  '.github/install-ci.mjs', '.github/install-ci.test.mjs', '.github/actions/verify/action.yml',
].includes(path);

export function affectedPackages(files, packages) {
  if (files === null) return packages.map((pkg) => pkg.name).sort();
  const selected = new Set();
  for (const file of files) {
    if (docsOnly(file) || isCiSelectionFile(file)) continue;
    const owner = packages.find((pkg) => file.startsWith(`${pkg.path}/`));
    // Shared tooling, dependency files and unknown paths must not silently skip checks.
    if (!owner) return packages.map((pkg) => pkg.name).sort();
    selected.add(owner.name);
  }
  let previous = -1;
  while (previous !== selected.size) {
    previous = selected.size;
    for (const pkg of packages) if (pkg.dependencies.some((dependency) => selected.has(dependency))) selected.add(pkg.name);
  }
  return [...selected].sort();
}

export function changedFiles(base, head, run = execFileSync) {
  if (!base || !head || !/^[a-f0-9]{40}$/.test(base) || !/^[a-f0-9]{40}$/.test(head)) return null;
  try {
    return run('git', ['diff', '--name-only', '--no-renames', '-z', `${base}...${head}`], { encoding: 'utf8' }).split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = process.env.CI_FULL === 'true' ? null : changedFiles(process.env.BASE_SHA, process.env.HEAD_SHA);
  const packages = affectedPackages(files, workspaces());
  const output = `packages=${JSON.stringify(packages)}\nrun=${packages.length > 0}\ndatabase=${process.env.CI_FEATURE !== 'true' && packages.includes('@lucidity/api')}\n`;
  console.log(files === null ? 'Full verification (manual run or no usable diff).' : `Changed files: ${files.length}`);
  console.log(output);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
}
