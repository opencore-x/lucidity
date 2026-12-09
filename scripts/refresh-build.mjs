import { basename } from 'node:path';

/** The build the daemon archive needs: the daemon and every workspace package it bundles, each
 * after its own dependencies. Building the daemon alone compiled against whatever `shared` had last
 * been built, so a pull that changed a shared type failed type-checking until someone built it. */
export function workspaceBuild(env, nodePath) {
  const filter = ['--filter', '@lucidity/daemon...', 'build'];
  const pnpm = env.npm_execpath && basename(env.npm_execpath).startsWith('pnpm') ? env.npm_execpath : undefined;
  if (pnpm && /\.[cm]?js$/.test(pnpm)) return { command: nodePath, argv: [pnpm, ...filter] };
  return { command: pnpm ?? 'pnpm', argv: filter };
}

const errorLine = /^(?:(?:[A-Za-z]*Error|Error)\b.*?:|.*\berror TS\d+:|npm error|ERR_PNPM\w*|.*\bERR_[A-Z_]+\b)/;

/** The first line a failed command printed that reads as the error, for the message that ends the run.
 * The full output has already gone to the terminal; this is what the last line must not lose. */
export function firstErrorLine(output) {
  return output.split('\n').map(line => line.trim()).find(line => errorLine.test(line));
}
