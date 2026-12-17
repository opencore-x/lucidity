import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { macJobLoaded } from './macBootstrapService.js';
import { readMetadata, owned } from './installationStore.js';

export const STANDALONE_LABEL = 'my.lucidity.daemon';
type Execute = (command: string, args: string[]) => Promise<string>;
const execute: Execute = async (command, args) =>
  (await promisify(execFile)(command, args, { timeout: 10_000, maxBuffer: 65_536 })).stdout;

export async function macJob(uid: number, label: string, run: Execute = execute) {
  let output = '';
  if (await macJobLoaded(uid, label, async (command, args) => { output = await run(command, args); })) return output;
}

export function assertMacJobDefinition(output: string, path: string, args: string[]) {
  const argumentBlock = output.match(/^\s*arguments = \{\n([^}]*)^\s*\}$/m)?.[1];
  if (!output.split('\n').some(line => line.trim() === `path = ${path}`) ||
      !argumentBlock || argumentBlock.trim().split('\n').map(line => line.trim()).join('\0') !== args.join('\0'))
    throw new Error('Loaded launchd service does not match the saved Lucidity definition.');
}

const drainReply = z.object({
  protocol: z.literal(1), pid: z.number().int().positive(),
  active: z.number().int().nonnegative(), owned: z.boolean(), accepting: z.boolean(),
});

/** The authenticated local gateway must shut admission for the same PID that
 * launchd owns. No process is stopped if the installed npm daemon lacks it. */
export function desktopMacStandalone(options: { path: string; directory: string; uid: number;
  run?: Execute; fetch?: typeof fetch; wait?: (ms: number) => Promise<void> }) {
  const { path, directory, uid, run = execute, fetch: request = fetch, wait = delay } = options;
  const job = () => macJob(uid, STANDALONE_LABEL, run);
  async function definition(contents: Buffer) {
    await owned(path, false);
    const { ProgramArguments } = z.object({
      Label: z.literal(STANDALONE_LABEL),
      ProgramArguments: z.tuple([z.string(), z.string()]),
    }).parse(JSON.parse(await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path])));
    const [node, entry] = ProgramArguments;
    if (!isAbsolute(node) || basename(node) !== 'node' ||
        !isAbsolute(entry) || !/\/node_modules\/@opencorelabs\/lucidity\/dist\/index\.js$/.test(entry))
      throw new Error('LaunchAgent does not select the npm Lucidity daemon.');
    if (!contents.equals(await readFile(path))) throw new Error('Standalone service definition changed.');
    return { args: ProgramArguments, entry };
  }
  return {
    async validateLegacy(contents: Buffer) { await definition(contents); },
    async drainLegacy() {
      await owned(path, false);
      const contents = await readFile(path);
      const { args, entry } = await definition(contents);
      const manifest = await readMetadata<{ name?: string }>(join(dirname(entry), '../package.json'));
      if (manifest.name !== '@opencorelabs/lucidity') throw new Error('Standalone service package identity could not be verified.');
      const pidFor = (output: string) => Number(output.match(/^\s*pid = (\d+)$/m)?.[1]);
      const initial = await job();
      if (initial === undefined) return;
      assertMacJobDefinition(initial, path, args);
      const pid = pidFor(initial);
      if (!pid) throw new Error('The standalone daemon is restarting. Retry after it is ready.');
      const settings = await readMetadata<{ chatPort?: number }>(join(directory, 'config.json'));
      const port = z.number().int().min(1).max(65535).parse(settings.chatPort ?? 4849);
      await owned(join(directory, 'chat-token'), false);
      const token = (await readFile(join(directory, 'chat-token'), 'utf8')).trim();
      const nonce = randomUUID();
      const command = async (action: 'acquire' | 'release') => {
        const response = await request(`http://127.0.0.1:${port}/maintenance`, {
          method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, nonce }), redirect: 'error', signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) throw new Error('The standalone daemon could not confirm a safe drain. Finish its work and stop its service before retrying.');
        return drainReply.parse(await response.json());
      };
      let stopped = false;
      try {
        const reply = await command('acquire');
        if (reply.pid !== pid || !reply.owned || reply.accepting)
          throw new Error('Standalone drain belongs to a different daemon. Retry when it is ready.');
        if (reply.active !== 0) throw new Error('The standalone daemon has active work. Retry after it finishes.');
        const current = await job();
        if (current === undefined || pidFor(current) !== pid || !contents.equals(await readFile(path)))
          throw new Error('Standalone service changed during drain. Retry after it is ready.');
        assertMacJobDefinition(current, path, args);
        await run('/bin/launchctl', ['bootout', `gui/${uid}/${STANDALONE_LABEL}`]);
        for (let attempt = 0; attempt < 25; attempt++) {
          if (await job() === undefined) { stopped = true; return; }
          await wait(200);
        }
        throw new Error('Standalone service has not finished unloading. Retry setup.');
      } finally {
        if (!stopped) await command('release').catch(() => {});
      }
    },
  };
}
