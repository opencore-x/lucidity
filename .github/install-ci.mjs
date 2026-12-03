import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workspaces } from './ci-scope.mjs';

export function installArgs(packages, known = workspaces()) {
  if (!Array.isArray(packages) || !packages.length ||
      packages.some((name) => !known.some((pkg) => pkg.name === name))) {
    throw new Error('CI_PACKAGES must contain known workspace names.');
  }
  // The root supplies Turbo; each selected workspace needs its build dependencies.
  return ['install', '--frozen-lockfile', '--filter=lucidity',
    ...[...new Set(packages)].map((name) => `--filter=${name}...`)];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = installArgs(JSON.parse(process.env.CI_PACKAGES ?? '[]'));
  console.log('pnpm', ...args);
  if (!process.argv.includes('--dry-run')) execFileSync('pnpm', args, { stdio: 'inherit' });
}
