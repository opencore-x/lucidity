import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Socket } from 'node:net';
import { homedir } from 'node:os';

const root = process.env.LUCIDITY_OFFLINE_FIXTURE_ROOT;
assert.ok(root && homedir() === root && root.includes('lucidity-offline-desktop.'));
// The preload and TSX's test imports can evaluate this file through different
// loaders in the same process. Install one guard with a single attempt counter.
const networkGuard = Symbol.for('lucidity.offline-desktop.network-guard');
const { attempted, localSockets, loopbackPorts } = globalThis[networkGuard] ??= installGuard();
export { attempted };
export function allowLocalSocket(path) {
  assert.match(path, /^\/private\/tmp\/lucidity-host-(read\.[^/]+\/offline-reads|write\.[^/]+\/offline-writes)\/r-[a-f0-9]{8}\.sock$/);
  localSockets.add(path);
  return () => localSockets.delete(path);
}
/** A listener this process opened on loopback, for the paired Wi-Fi fixtures. */
export function allowLoopbackPort(port) {
  loopbackPorts.add(port);
  return () => loopbackPorts.delete(port);
}
function installGuard() {
  const attempted = new Map();
  const localSockets = new Set();
  const loopbackPorts = new Set();
  function deny(kind) {
    attempted.set(kind, (attempted.get(kind) ?? 0) + 1);
    throw new Error('Network disabled in the offline Desktop fixture');
  }
  globalThis.fetch = async input => {
    const path = new URL(typeof input === 'object' && 'url' in input ? input.url : input).pathname;
    return deny('fetch ' + path);
  };
  // Legacy fixture paths never nominate a socket and reject all connections.
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    const path = typeof options === 'string' ? options : options?.path;
    if (localSockets.has(path) || (options?.host === '127.0.0.1' && loopbackPorts.has(Number(options.port))))
      return Reflect.apply(connect, this, args);
    return deny('socket');
  };
  return { attempted, localSockets, loopbackPorts };
}

// The sidebar is rendered to markup in Node. Its CSS is outside this probe.
const extensions = createRequire(import.meta.url).extensions;
extensions['.css'] = (_module, file) => {
  assert.ok(file.endsWith('/renderer/repositoryFolders.css'), 'Unexpected fixture stylesheet');
};
