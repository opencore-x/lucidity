const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

// Launch the installed Electron binary directly so failures retain its actual exit status.
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const profile = mkdtempSync(join(tmpdir(), 'lucidity-encryption-'));
console.log(`Launching Electron encryption smoke: ${electron}`);
try {
  const { error, status, signal } = spawnSync(electron, [join(__dirname, 'encryption-smoke.cjs'), profile], {
    env, stdio: 'inherit', timeout: 60_000,
  });
  if (error) throw error;
  if (signal) throw new Error(`Electron encryption smoke terminated by ${signal}`);
  if (status !== 0) throw new Error(`Electron encryption smoke exited with status ${status}`);
  console.log('Electron encryption smoke exited with status 0');
} finally {
  // Electron may still hold Windows profile handles until the process exits.
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
