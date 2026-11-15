import { build } from 'esbuild';
import { rm } from 'node:fs/promises';
import { mainBuildOptions } from './main-build-options.mjs';
await rm(new URL('../dist-main/', import.meta.url), { recursive: true, force: true });
await build(mainBuildOptions());
