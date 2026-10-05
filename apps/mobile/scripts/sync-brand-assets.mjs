// Rasterize the same Figma exports used by the connect-computer page. Never redraw them.
import { Buffer } from 'node:buffer';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const source = new URL('../../../packages/shared/assets/brand/', import.meta.url);
const output = new URL('../assets/images/', import.meta.url);
const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
const check = process.argv.includes('--check');
const auroraStyle = JSON.parse(await readFile(new URL('../assets/aurora.json', import.meta.url)));
const rgb = (hex) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));

// Match AuroraBackdrop's violet palette and soft, additive pools of light, composed
// for a square icon. Keep the gradient separate from Android's transparent mark.
const violet = Object.fromEntries(
  Object.entries(auroraStyle.palettes.violet).map(([name, hex]) => [name, rgb(hex)])
);

function lobe(x, y, cx, cy, rx, ry) {
  return Math.max(0, 1 - Math.hypot((x - cx) / rx, (y - cy) / ry)) ** 2;
}

async function aurora(size, viewport = 1) {
  const pixels = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5 - size / 2) / (size * viewport) + 0.5;
      const v = (y + 0.5 - size / 2) / (size * viewport) + 0.5;
      const core = lobe(u, v, 0.48, 0.4, 0.9, 0.64) * 1.05;
      const accent = lobe(u, v, 0.12, 0.13, 0.72, 0.5) * 0.55;
      const mid = lobe(u, v, 0.93, 0.7, 0.78, 0.6) * 0.85 + lobe(u, v, 0.5, 1.15, 1.2, 0.44) * 0.65;
      // The same static grain as the landing, without a status-bar blackout band.
      const hash = Math.sin((x + 0.5) * 127.1 + (y + 0.5) * 311.7) * 43758.5453123;
      const grain = (hash - Math.floor(hash) - 0.5) * auroraStyle.grain * 255;
      for (let channel = 0; channel < 3; channel++) {
        pixels[(y * size + x) * 3 + channel] = Math.round(
          Math.max(
            0,
            Math.min(
              255,
              violet.core[channel] * core +
                violet.accent[channel] * accent +
                violet.mid[channel] * mid +
                grain
            )
          )
        );
      }
    }
  }
  return sharp(pixels, { raw: { width: size, height: size, channels: 3 } })
    .png()
    .toBuffer();
}

/** Same normalized mesh as AuroraBackdrop; only the background stretches, never the logo. */
async function splashBackground(width, height) {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const fade = Math.min(1, v / auroraStyle.statusBarFade);
    const statusBar = fade * fade * (3 - 2 * fade);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const color = [0, 0, 0];
      for (const { color: name, center, radius, strength } of auroraStyle.lobes) {
        const intensity = lobe(u, v, ...center, ...radius) * strength;
        for (let channel = 0; channel < 3; channel++) {
          color[channel] += violet[name][channel] * intensity;
        }
      }
      const hash = Math.sin((x + 0.5) * 127.1 + (y + 0.5) * 311.7) * 43758.5453123;
      const grain = (hash - Math.floor(hash) - 0.5) * auroraStyle.grain * 255;
      for (let channel = 0; channel < 3; channel++) {
        pixels[(y * width + x) * 3 + channel] = Math.round(
          Math.max(0, Math.min(255, color[channel] * statusBar + grain))
        );
      }
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

async function artwork(name, width, height, variant = 'chalk') {
  const svg = await readFile(new URL(`lucidity-${name}-${variant}.svg`, source));
  const original = await sharp(svg).metadata();
  // Render vectors at the target resolution instead of enlarging a small raster.
  const density = Math.ceil(72 * Math.max(width / original.width, height / original.height));
  return sharp(svg, { density })
    .resize(width, height, { fit: 'contain', background: transparent })
    .png()
    .toBuffer();
}

async function square(size, markWidth, { gradient = false, opticalOffset = false } = {}) {
  const markHeight = Math.round((markWidth * 74) / 75);
  const mark = await artwork('mark', markWidth, markHeight);
  // The nose leaves little visual weight on the left; move the silhouette 4% of
  // its width left without altering any of the original paths.
  const left = Math.round((size - markWidth) / 2 - (opticalOffset ? markWidth * 0.04 : 0));
  const top = Math.round((size - markHeight) / 2);
  if (left < 0 || top < 0 || left + markWidth > size || top + markHeight > size) {
    throw new Error('The mark must fit wholly inside its canvas.');
  }
  const background = gradient
    ? sharp(await aurora(size))
    : sharp({ create: { width: size, height: size, channels: 4, background: transparent } });
  const image = background.composite([{ input: mark, left, top }]);
  // Store icons must be opaque, including their corners. The OS supplies the mask.
  if (gradient) image.removeAlpha();
  return image.png().toBuffer();
}

const assets = {
  'icon.png': () => square(1024, 640, { gradient: true, opticalOffset: true }),
  // 432px fits wholly inside Android's 66/108 safe circle, including the square chin.
  'adaptive-icon.png': () => square(1024, 432, { opticalOffset: true }),
  // Match the iOS composition within Android's visible 72dp of each 108dp layer.
  'adaptive-icon-background.png': () => aurora(1024, 72 / 108),
  'splash.png': () => square(1024, 1000),
  'splash-background.png': () => splashBackground(1080, 2160),
  // 464px fits wholly inside the Android splash's 2/3-diameter safe circle.
  'splash-android.png': () => square(1024, 464),
  'favicon.png': () => square(64, 44, { gradient: true, opticalOffset: true }),
  'lucidity-wordmark.png': () => artwork('wordmark', 609, 246),
  'lucidity-mark-chalk.png': () => artwork('mark', 96, 96),
  'lucidity-mark-ink.png': () => artwork('mark', 96, 96, 'ink'),
};

for (const [name, render] of Object.entries(assets)) {
  const data = await render();
  const destination = new URL(name, output);
  if (check) {
    const saved = await readFile(destination);
    // Compare decoded artwork, not platform-dependent PNG compression. Native
    // compositing also rounds a few color channels differently on macOS/Linux
    // (measured: 27/3,145,728 channels in icon.png, 3/12,288 in favicon.png).
    // Allow one level in at most 0.1% of color channels. Dimensions, alpha, and
    // larger or widespread color differences must still match exactly.
    const [expected, actual] = await Promise.all(
      [data, saved].map((image) => sharp(image).raw().toBuffer({ resolveWithObject: true }))
    );
    const sameShape = ['width', 'height', 'channels'].every(
      (key) => expected.info[key] === actual.info[key]
    );
    if (!sameShape || !expected.data.equals(actual.data)) {
      let maxDifference = 0;
      let changed = 0;
      let alphaChanged = false;
      if (sameShape) {
        for (let i = 0; i < expected.data.length; i++) {
          const difference = Math.abs(expected.data[i] - actual.data[i]);
          maxDifference = Math.max(maxDifference, difference);
          if (difference) changed++;
          if (difference && expected.info.channels === 4 && i % 4 === 3) alphaChanged = true;
        }
      }
      const roundingOnly =
        sameShape && !alphaChanged && maxDifference <= 1 && changed / expected.data.length <= 0.001;
      if (!roundingOnly) {
        throw new Error(
          `${name} is stale; run pnpm brand:sync. ` +
            JSON.stringify({ sameShape, maxDifference, changed, alphaChanged })
        );
      }
    }
  } else {
    await writeFile(destination, data);
  }
  console.log(`${check ? 'Verified' : 'Generated'} ${fileURLToPath(destination)}`);
}
