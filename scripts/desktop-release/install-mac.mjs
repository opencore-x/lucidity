import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const macApp = 'Lucidity Build.app';
const executable = 'Contents/MacOS/Lucidity Build';
const command = (file, args) => execFileSync(file, args, { encoding: 'utf8', timeout: 120_000 }).trim();

/** Copy a previously verified signed DMG into the disposable runner's install directory. */
export async function installMac({ image, destination, version, arch }) {
  assert(process.platform === 'darwin' && process.arch === arch && ['arm64', 'x64'].includes(arch) &&
    process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted',
  'Require the matching hosted macOS runner');
  assert(path.isAbsolute(image) && path.isAbsolute(destination) && path.basename(destination) === macApp);
  const parent = await realpath(path.dirname(destination));
  const relative = path.relative(await realpath(process.env.RUNNER_TEMP), parent);
  assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative),
    'Install inside an isolated runner directory');
  const existing = await lstat(destination).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) assert(existing.isDirectory(), 'Expected a private app directory');

  const scratch = await mkdtemp(path.join(parent, '.mac-install-'));
  const mount = path.join(scratch, 'image');
  const staged = path.join(scratch, macApp);
  const previous = path.join(scratch, 'previous.app');
  let attached = false;
  let preservePrevious = false;
  try {
    await mkdir(mount);
    command('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, image]);
    attached = true;
    command('/usr/bin/ditto', [path.join(mount, macApp), staged]);
    command('/usr/bin/hdiutil', ['detach', mount]);
    attached = false;
    command('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged]);
    command('/usr/sbin/spctl', ['--assess', '--type', 'execute', staged]);
    command('/usr/bin/lipo', [path.join(staged, executable), '-verify_arch', arch === 'arm64' ? 'arm64' : 'x86_64']);
    assert.equal(command('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw',
      path.join(staged, 'Contents', 'Info.plist')]), version, 'Installed macOS version differs');
    if (existing) await rename(destination, previous);
    try {
      await rename(staged, destination);
    } catch (error) {
      if (existing) {
        preservePrevious = true;
        await rename(previous, destination);
        preservePrevious = false;
      }
      throw error;
    }
    return path.join(destination, executable);
  } finally {
    if (attached) command('/usr/bin/hdiutil', ['detach', mount]);
    // If rollback failed, leave the prior bundle available in runner scratch.
    if (!preservePrevious) await rm(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [image, destination, version, arch, ...extra] = process.argv.slice(2);
  assert(image && destination && version && arch && !extra.length, 'Pass the verified DMG, destination, version and arch');
  await installMac({ image, destination, version, arch });
}
