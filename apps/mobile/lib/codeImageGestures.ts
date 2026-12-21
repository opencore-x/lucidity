export type ImageSize = { width: number; height: number };
export type ImageOffset = { x: number; y: number };

export function imageSwipeStep(x: number, y: number, scale: number, pinched: boolean): -1 | 0 | 1 {
  'worklet';
  if (pinched || scale > 1 || Math.abs(x) < 60 || Math.abs(x) < 1.4 * Math.abs(y)) return 0;
  return x < 0 ? 1 : -1;
}

export function clampImageOffset(offset: ImageOffset, scale: number, viewport: ImageSize, image: ImageSize): ImageOffset {
  'worklet';
  if (!image.width || !image.height || !viewport.width || !viewport.height) return { x: 0, y: 0 };
  const fit = Math.min(viewport.width / image.width, viewport.height / image.height);
  const xLimit = Math.max(0, (image.width * fit * scale - viewport.width) / 2);
  const yLimit = Math.max(0, (image.height * fit * scale - viewport.height) / 2);
  return {
    x: xLimit ? Math.min(xLimit, Math.max(-xLimit, offset.x)) : 0,
    y: yLimit ? Math.min(yLimit, Math.max(-yLimit, offset.y)) : 0,
  };
}
