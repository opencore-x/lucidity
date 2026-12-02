// Package the review attachment with its fonts, styles, scripts and image embedded.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const base = fileURLToPath(new URL('.', import.meta.url));
const output = fileURLToPath(new URL('../../../.context/website-design', import.meta.url));
const dataUrl = async (filename) => {
  const mime = { '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }[path.extname(filename)];
  return `data:${mime};base64,${(await readFile(path.resolve(base, filename))).toString('base64')}`;
};
let html = await readFile(path.join(base, 'index.html'), 'utf8');
for (const match of [...html.matchAll(/<link\s+rel="stylesheet"\s+href="([^"]+)"\s*\/>/g)]) {
  let css = await readFile(path.resolve(base, match[1]), 'utf8');
  for (const font of [...css.matchAll(/url\('([^']+)'\)/g)]) {
    css = css.replace(font[0], `url("${await dataUrl(font[1])}")`);
  }
  html = html.replace(match[0], `<style>${css}</style>`);
}
const scripts = [];
for (const match of [...html.matchAll(/<script\s+src="([^"]+)"\s+defer><\/script>/g)]) {
  scripts.push(await readFile(path.resolve(base, match[1]), 'utf8'));
  html = html.replace(match[0], '');
}
for (const match of [...html.matchAll(/(src|href)="([^"]+\.(?:svg|png))"/g)]) {
  html = html.replace(match[0], `${match[1]}="${await dataUrl(match[2])}"`);
}
html = html.replace('class="product-capture"', 'download="lucidity-desktop.png" class="product-capture"');
html = html.replace('</body>', scripts.map(script => `<script>${script}</script>`).join('\n') + '</body>');
await mkdir(output, { recursive: true });
await writeFile(path.join(output, 'lucidity-design.html'), html);
console.log('Created .context/website-design/lucidity-design.html');
