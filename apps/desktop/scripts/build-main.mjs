import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts', 'src/preload.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outdir: 'dist-main',
  outExtension: { '.js': '.cjs' },
  external: ['electron'],
});
