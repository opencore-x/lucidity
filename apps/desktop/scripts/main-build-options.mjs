import { fileURLToPath } from 'node:url';

export function mainBuildOptions() {
  const release = process.env.LUCIDITY_CODE_RELEASE_ID ?? null;
  if (release && !/^[a-zA-Z0-9._-]{1,120}$/.test(release)) throw new Error('Invalid desktop release identity');
  return {
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    entryPoints: ['src/main.ts', 'src/preload.ts'],
    bundle: true,
    minify: Boolean(release),
    sourcemap: false,
    platform: 'node',
    format: 'cjs',
    outdir: 'dist-main',
    outExtension: { '.js': '.cjs' },
    external: ['electron'],
    define: { __LUCIDITY_CODE_RELEASE_ID__: JSON.stringify(release) },
  };
}
