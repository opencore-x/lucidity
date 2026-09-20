import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error(
    'The Parakeet speech helper requires an Apple Silicon Mac with macOS 14 or later.',
  );
}
const root = fileURLToPath(new URL('..', import.meta.url));
const args = [
  'build',
  '--package-path',
  join(root, 'native/speech'),
  '-c',
  'release',
  '--product',
  'lucidity-speech',
];
const build = spawnSync('swift', args, { stdio: 'inherit' });
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);
const bin = spawnSync('swift', [...args, '--show-bin-path'], {
  encoding: 'utf8',
});
if (bin.status !== 0)
  throw new Error(bin.stderr || 'Could not locate the speech helper.');
for (const target of ['assets/speech', 'dist/assets/speech']) {
  const directory = join(root, target);
  mkdirSync(directory, { recursive: true });
  const destination = join(directory, 'lucidity-speech');
  copyFileSync(join(bin.stdout.trim(), 'lucidity-speech'), destination);
  chmodSync(destination, 0o755);
}
