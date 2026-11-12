import type { HarnessImage } from '@lucidity/shared';

export interface ComposerImage extends HarnessImage {
  id: string;
  name: string;
  offset?: number;
}

export const MAX_COMPOSER_IMAGES = 6;
const MAX_BASE64 = 5_000_000;

/** Keep inline room payloads bounded, while retaining PNG text detail when possible. */
export async function prepareComposerImage(file: File): Promise<ComposerImage> {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
    throw new Error('Drop PNG, JPEG, WebP or GIF images into the composer.');
  }
  if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} is too large. Choose an image under 20 MB.`);
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error(`Could not read ${file.name}. Choose another image.`); }
  try {
    const scale = Math.min(1, 1568 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare this image. Try again.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let mediaType: HarnessImage['mediaType'] = 'image/png';
    let dataBase64 = canvas.toDataURL(mediaType).split(',')[1];
    if (dataBase64.length > MAX_BASE64) {
      // Flatten transparency onto white before the JPEG fallback.
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      mediaType = 'image/jpeg';
      dataBase64 = canvas.toDataURL(mediaType, 0.85).split(',')[1];
    }
    if (!dataBase64 || dataBase64.length > MAX_BASE64) throw new Error(`${file.name} is too large to attach.`);
    return { id: crypto.randomUUID(), name: file.name.slice(0, 255) || 'Image', mediaType, dataBase64 };
  } finally { bitmap.close(); }
}
