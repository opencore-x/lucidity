import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Data } from 'resedit';
import sharp from 'sharp';

if (process.platform !== 'darwin') throw new Error('Generate desktop icons on macOS with iconutil.');
const assets = fileURLToPath(new URL('../assets/', import.meta.url));
// Reuse the mobile icon's original artwork and violet aurora composition.
const source = await readFile(new URL('../../mobile/assets/images/icon.png', import.meta.url));
const mask = Buffer.from('<svg width="1024" height="1024"><rect x="64" y="64" width="896" height="896" rx="200" fill="white"/></svg>');
const png = await sharp(source).resize(896, 896).ensureAlpha()
  .extend({ top: 64, bottom: 64, left: 64, right: 64, background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
await writeFile(path.join(assets, 'icon.png'), png);

const ico = new Data.IconFile();
for (const size of [16, 24, 32, 48, 64, 128, 256]) {
  const image = await sharp(png).resize(size, size).png({ palette: true, colours: 256, dither: 0 }).toBuffer();
  ico.icons.push({ data: Data.RawIconItem.from(image, size, size, 32) });
}
await writeFile(path.join(assets, 'icon.ico'), Buffer.from(ico.generate()));

const temporary = await mkdtemp(path.join(tmpdir(), 'lucidity-icons-'));
try {
  const iconset = path.join(temporary, 'Lucidity.iconset');
  await mkdir(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
      await sharp(png).resize(size * scale, size * scale).toFile(path.join(iconset, name));
    }
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', path.join(assets, 'icon.icns'), iconset]);
} finally { await rm(temporary, { recursive: true, force: true }); }
console.log('Generated rounded Lucidity PNG, ICO and ICNS icons.');
