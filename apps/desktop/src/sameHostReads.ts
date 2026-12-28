import { join } from 'node:path';

/** Same-computer reads stay off unless LUCIDITY_DESKTOP_HOST_READS=1, the Desktop counterpart of the
 * daemon's LUCIDITY_DAEMON_HOST_READS. Both are needed: the daemon serves the private endpoint and
 * Desktop enrolls with it and reads through it. */
export function sameHostReadDirectory(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string) {
  return env.LUCIDITY_DESKTOP_HOST_READS === '1' && platform === 'darwin' ? join(home, '.lucidity', 'offline-reads') : undefined;
}

/** Same-computer sends have their own switch, the Desktop counterpart of LUCIDITY_DAEMON_HOST_WRITES. */
export function sameHostWriteDirectory(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string) {
  return env.LUCIDITY_DESKTOP_HOST_WRITES === '1' && platform === 'darwin' ? join(home, '.lucidity', 'offline-writes') : undefined;
}

/** Keeps same-Mac write offers, encrypted, across a Desktop restart. Off unless set. */
export function keepSameHostWrites(env: NodeJS.ProcessEnv) {
  return env.LUCIDITY_DESKTOP_KEEP_HOST_WRITES === '1';
}

