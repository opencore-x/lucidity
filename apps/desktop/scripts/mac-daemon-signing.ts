import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { DaemonSetupManifestSchema, DesktopDaemonSetup } from '../src/daemonSetup.js';

const exec = promisify(execFile);
const magic = new Set(['feedface', 'cefaedfe', 'feedfacf', 'cffaedfe', 'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca']);
const upstreamClaudeTeam = 'Q6L2SF6YDW';
const upstreamClaudePaths = new Set(['arm64', 'x64'].map(arch =>
  `lucidity/node_modules/@anthropic-ai/claude-agent-sdk-darwin-${arch}/claude`));
const configSchema = z.object({
  bundle: z.object({ directory: z.string().refine(path.isAbsolute), manifestSha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  identity: z.string().regex(/^Developer ID Application: .+/), team: z.string().regex(/^[A-Z0-9]{10}$/),
  // Explicitly reviewed build inputs, never client-provided paths. Libraries normally need none.
  entitlements: z.record(z.string(), z.string().refine(path.isAbsolute)),
}).strict();

export async function nativePayloadFiles(directory: string, files: string[]) {
  const result: string[] = [];
  for (const file of files) {
    const handle = await open(path.join(directory, file), 'r');
    try {
      const header = Buffer.alloc(4); const { bytesRead } = await handle.read(header, 0, 4, 0);
      if (bytesRead === 4 && magic.has(header.toString('hex'))) result.push(file);
    } finally { await handle.close(); }
  }
  return result.sort();
}

export async function verifyMacDaemonSignatures(directory: string, files: string[], team: string) {
  if (process.platform !== 'darwin' || !/^[A-Z0-9]{10}$/.test(team)) throw Error('Mac signing requires a target team on macOS');
  const native = await nativePayloadFiles(directory, files);
  if (!native.includes('node')) throw Error('Setup must include a native Node executable');
  for (const file of files) {
    if (upstreamClaudePaths.has(file) && !native.includes(file)) throw Error(`Expected native Claude Code: ${file}`);
  }
  const developerId = 'anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists';
  for (const file of native) {
    const full = path.join(directory, file);
    const upstream = upstreamClaudePaths.has(file);
    const signingTeam = upstream ? upstreamClaudeTeam : team;
    const identifier = upstream ? ' and identifier "com.anthropic.claude-code"' : '';
    const requirement = `${developerId} and certificate leaf[subject.OU] = "${signingTeam}"${identifier}`;
    await exec('/usr/bin/codesign', ['--verify', '--strict', '-R', `=${requirement}`, full]);
    const { stderr } = await exec('/usr/bin/codesign', ['--display', '--verbose=4', full]);
    if (!/flags=.*\bruntime\b/.test(stderr) || !/^Timestamp=/m.test(stderr))
      throw Error(`Native setup code needs hardened runtime and a trusted timestamp: ${file}`);
  }
  return native;
}

/** Sign a fresh copy before its inventory becomes an installer/archive identity. */
export async function signMacDaemonSetup(input: unknown, destination: string) {
  const config = configSchema.parse(input);
  if (process.platform !== 'darwin') throw Error('Sign Mac payloads on macOS');
  const source = await realpath(config.bundle.directory);
  const raw = await readFile(path.join(source, 'manifest.json'));
  if (raw.length > 4 * 1024 ** 2 || createHash('sha256').update(raw).digest('hex') !== config.bundle.manifestSha256)
    throw Error('Payload manifest differs from the reviewed bundle');
  const manifest = DaemonSetupManifestSchema.parse(JSON.parse(raw.toString()));
  if (!manifest.platform.startsWith('darwin-') || manifest.bootstrap.release.runtimeArchives)
    throw Error('Sign the original Mac payload before packing or finalizing its release');
  const verifier = (payload: string) => new DesktopDaemonSetup({ payload, retained: '', managed: '',
    target: manifest.platform, apiUrl: manifest.apiUrl, view: () => ({ auth: 'signed-out', connected: false, presence: null }) });
  await verifier(source).verifyPayload();
  const native = await nativePayloadFiles(source, Object.keys(manifest.files));
  if (!native.includes('node') || !config.entitlements.node) throw Error('Supply reviewed Node entitlements');
  for (const [file, plist] of Object.entries(config.entitlements)) {
    if (upstreamClaudePaths.has(file)) throw Error(`Cannot change upstream Claude Code entitlements: ${file}`);
    if (!native.includes(file)) throw Error(`Entitlements target is not native payload code: ${file}`);
    const { stdout } = await exec('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist]);
    const entitlements = JSON.parse(stdout);
    if (entitlements['com.apple.security.get-task-allow']) throw Error('Distribution must not enable debugger attachment');
  }
  const output = path.join(await realpath(path.dirname(path.resolve(destination))), path.basename(destination));
  const relative = path.relative(source, output);
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)))
    throw Error('Signed output must be outside the original payload');
  await mkdir(output, { mode: 0o700 });
  try {
    for (const file of Object.keys(manifest.files)) {
      const target = path.join(output, file);
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(path.join(source, file), target);
    }
    await writeFile(path.join(output, 'manifest.json'), raw, { flag: 'wx' });
    await verifier(output).verifyPayload();
    const signedFiles = native.filter(file => !upstreamClaudePaths.has(file));
    for (const file of signedFiles) {
      const target = path.join(output, file), entitlements = config.entitlements[file];
      await chmod(target, 0o755);
      await exec('/usr/bin/codesign', ['--force', '--sign', config.identity, '--timestamp', '--options', 'runtime',
        ...(entitlements ? ['--entitlements', entitlements] : []), target], { timeout: 120_000 });
      manifest.files[file] = createHash('sha256').update(await readFile(target)).digest('hex');
    }
    await verifyMacDaemonSignatures(output, Object.keys(manifest.files), config.team);
    await writeFile(path.join(output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const verified = await verifier(output).verifyPayload();
    return { directory: output, manifestSha256: verified.id, signedFiles,
      preservedFiles: native.filter(file => upstreamClaudePaths.has(file)), team: config.team };
  } catch (error) { await rm(output, { recursive: true, force: true }); throw error; }
}
