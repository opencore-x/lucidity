import { waitForHandover } from '../handoverControl.js';

// A test-only independent helper receives its capability through inherited IPC.
// No secret appears in argv, environment, stdout or a world-readable file.
process.once('message', async (message: Parameters<typeof waitForHandover>) => {
  try { await waitForHandover(...message); process.exitCode = 0; }
  catch { process.exitCode = 1; }
  finally { process.disconnect(); }
});
