import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Socket } from 'node:net';
import { homedir } from 'node:os';

const root = process.env.LUCIDITY_OFFLINE_FIXTURE_ROOT;
assert.ok(root && homedir() === root && root.includes('lucidity-offline-desktop.'));
export const attempted = new Map();
function deny(kind) {
  attempted.set(kind, (attempted.get(kind) ?? 0) + 1);
  throw new Error('Network disabled in the offline Desktop fixture');
}
// Neither route needs Node network sockets. Patch before fixture modules load.
globalThis.fetch = async (input) => {
  const path = new URL(typeof input === 'object' && 'url' in input ? input.url : input).pathname;
  return deny('fetch ' + path);
};
Socket.prototype.connect = function () { return deny('socket'); };

// The sidebar is rendered to markup in Node. Its CSS is outside this probe.
const extensions = createRequire(import.meta.url).extensions;
extensions['.css'] = (_module, file) => {
  assert.ok(file.endsWith('/renderer/repositoryFolders.css'), 'Unexpected fixture stylesheet');
};
