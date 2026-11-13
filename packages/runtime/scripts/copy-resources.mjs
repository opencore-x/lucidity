import { copyFile, mkdir } from 'node:fs/promises';

const output = new URL('../dist/persona/', import.meta.url);
await mkdir(output, { recursive: true });
await copyFile(new URL('../src/persona/lucid.md', import.meta.url), new URL('lucid.md', output));
