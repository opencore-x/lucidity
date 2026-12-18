import { execFileSync } from 'node:child_process';
import { workspaces } from './ci-scope.mjs';

const packages = JSON.parse(process.env.CI_PACKAGES ?? '[]');
const known = new Set(workspaces().map((pkg) => pkg.name));
if (!Array.isArray(packages) || !packages.length || packages.some((pkg) => !known.has(pkg))) {
  throw new Error('CI_PACKAGES must contain known workspace names.');
}
const apiPackage = process.env.CI_API_PACKAGE === 'true';
const checked = packages.filter((name) => !apiPackage || name !== '@lucidity/api');
const filters = checked.map((pkg) => `--filter=${pkg}`);
// Each test task also starts worker processes. Turbo's default ten concurrent
// tasks starves stdio startup and crash-recovery tests on hosted runners.
const concurrency = '--concurrency=2';
const feature = process.env.CI_FEATURE === 'true';
const commands = !checked.length ? [] : feature ? [
  ['exec', 'turbo', 'run', 'check-types', 'lint', ...filters, concurrency],
  // The mobile integration suite is separate; API database tests skip when no
  // TEST_DATABASE_URL is supplied. Local feature checks retain their pure units.
  ['exec', 'turbo', 'run', 'test', ...filters.filter((f) => f !== '--filter=@lucidity/mobile'), concurrency],
] : [['exec', 'turbo', 'run', 'check-types', 'lint', 'test', ...filters, concurrency]];
if (feature && checked.length === 1 && checked[0] === '@lucidity/mobile') commands.pop();
if (feature && packages.includes('@lucidity/mobile')) commands.push(['--filter', '@lucidity/mobile', 'test:unit']);
if (packages.includes('@lucidity/runtime')) commands.unshift(['--filter', '@lucidity/runtime', 'check-runtime-pins']);
// This cross-package check owns the same test database as the API suite. Run it
// after Turbo finishes, never concurrently with API fixtures resetting tables.
if (process.env.TEST_DATABASE_URL && packages.includes('@lucidity/api') && packages.includes('@lucidity/mobile')) {
  if (apiPackage) commands.push(['--filter', '@lucidity/api...', 'build']);
  commands.push(['--filter', '@lucidity/mobile', 'exec', 'tsx', '--test', '--test-force-exit',
    '../../spikes/mobile-sync/powersync/task-api.test.mts']);
}
// This loopback scenario needs the real desktop, room and daemon dependency trees.
if (['@lucidity/daemon', '@lucidity/api', '@lucidity/desktop'].every(name => packages.includes(name))) {
  commands.push(['--filter', '@lucidity/daemon', 'exec', 'node', '--import', 'tsx', '--test', '--test-force-exit',
    '../../scripts/relay-registration.test.mjs']);
}
for (const args of commands) {
  console.log('pnpm', ...args);
  if (!process.argv.includes('--dry-run')) execFileSync('pnpm', args, { stdio: 'inherit' });
}
