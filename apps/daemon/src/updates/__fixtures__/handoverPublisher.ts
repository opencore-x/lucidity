import { publishHandoverControl } from '../handoverDiscovery.js';
// Acceptance-only process; the secret is never sent through stdout/argv/IPC.
process.once('message', async (message: { directory: string }) => {
  try {
    await publishHandoverControl(message.directory, { async prepareHandover() {}, async cancelHandover() {} });
    process.send?.({ ready: true });
  } catch { process.send?.({ ready: false }); process.exitCode = 1; process.disconnect?.(); }
});
