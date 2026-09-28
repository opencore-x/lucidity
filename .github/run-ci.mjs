import { execFileSync } from 'node:child_process';
import { workspaces } from './ci-scope.mjs';

const packages = JSON.parse(process.env.CI_PACKAGES ?? '[]');
const known = new Set(workspaces().map((pkg) => pkg.name));
if (!Array.isArray(packages) || !packages.length || packages.some((pkg) => !known.has(pkg))) {
  throw new Error('CI_PACKAGES must contain known workspace names.');
}
const filters = packages.map((pkg) => `--filter=${pkg}`);
const commands = [
  ['exec', 'turbo', 'run', 'check-types', 'lint', 'test', ...filters],
];
if (packages.includes('@lucidity/runtime')) commands.unshift(['--filter', '@lucidity/runtime', 'check-runtime-pins']);
for (const args of commands) {
  console.log('pnpm', ...args);
  if (!process.argv.includes('--dry-run')) execFileSync('pnpm', args, { stdio: 'inherit' });
}
