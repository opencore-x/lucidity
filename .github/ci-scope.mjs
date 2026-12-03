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
  '.github/workflows/ci.yml', '.github/workflows/prerelease.yml',
  '.github/run-ci.mjs', '.github/run-ci.test.mjs',
  '.github/install-ci.mjs', '.github/install-ci.test.mjs', '.github/actions/verify/action.yml',
].includes(path);

export function affectedPackages(files, packages) {
  if (files === null) return packages.map((pkg) => pkg.name).sort();
  const selected = new Set();
  for (const file of files) {
    if (docsOnly(file) || isCiSelectionFile(file)) continue;
    if (file.startsWith('infra/api/')) { selected.add('@lucidity/api'); continue; }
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

export function verificationPlan(packages, apiPackage = false) {
  const crossApiMobile = packages.includes('@lucidity/api') && packages.includes('@lucidity/mobile');
  return {
    packages,
    run: packages.some((name) => !apiPackage || name !== '@lucidity/api'),
    database: packages.includes('@lucidity/api') && (!apiPackage || crossApiMobile),
  };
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
  const plan = verificationPlan(packages, process.env.CI_API_PACKAGE === 'true');
  const output = `packages=${JSON.stringify(packages)}\nrun=${plan.run}\ndatabase=${process.env.CI_FEATURE !== 'true' && plan.database}\n`;
  console.log(files === null ? 'Full verification (manual run or no usable diff).' : `Changed files: ${files.length}`);
  console.log(output);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
}
