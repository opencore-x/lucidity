import { spawnSync } from 'node:child_process';

// Every suite runs even after an earlier one fails, so one run reports them all.
const suites = ['test:unit', 'test:bootstrap', 'test:process', 'test:crash'];
const failed = suites.filter(
  (suite) => spawnSync('pnpm', ['run', suite], { stdio: 'inherit', shell: process.platform === 'win32' }).status !== 0,
);
if (failed.length) {
  console.error(`\nFailed daemon suites: ${failed.join(', ')}`);
  process.exitCode = 1;
}
