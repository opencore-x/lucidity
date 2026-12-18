import { fileURLToPath } from 'node:url';

export function mainBuildOptions() {
  const release = process.env.LUCIDITY_CODE_RELEASE_ID ?? null;
  if (release && !/^[a-zA-Z0-9._-]{1,120}$/.test(release)) throw new Error('Invalid desktop release identity');
  const seal = process.env.LUCIDITY_DAEMON_SETUP_SEAL;
  if (seal && !/^[a-f0-9]{64}:[a-f0-9]{64}$/.test(seal)) throw Error('Invalid desktop setup archive seal');
  const [manifestSha256, archiveSha256] = seal?.split(':') ?? [];
  return {
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    // Both the watched compiler and the production bundle follow shared source after a pull.
    tsconfig: 'tsconfig.json',
    entryPoints: ['src/main.ts', 'src/preload.ts'],
    bundle: true,
    minify: Boolean(release),
    sourcemap: false,
    platform: 'node',
    format: 'cjs',
    outdir: 'dist-main',
    outExtension: { '.js': '.cjs' },
    external: ['electron'],
    define: {
      __LUCIDITY_CODE_RELEASE_ID__: JSON.stringify(release),
      __LUCIDITY_DAEMON_SETUP_SEAL__: JSON.stringify(seal ? { manifestSha256, archiveSha256 } : null),
    },
  };
}
