export type ItemSize = { width: number; height: number };

/** Pack whole items in reading order, allowing each line its tallest item's height. */
export function wrapLayout(
  sizes: ItemSize[],
  maxWidth: number,
  spacing: number,
  lineSpacing: number
) {
  let x = 0;
  let y = 0;
  let lineHeight = 0;

  const positions = sizes.map(({ width, height }) => {
    // A conditional child (such as a project that hasn't loaded) occupies no space.
    if (width === 0 || height === 0) return { x: 0, y: 0 };
    if (x > 0 && x + width > maxWidth) {
      x = 0;
      y += lineHeight + lineSpacing;
      lineHeight = 0;
    }
    const position = { x, y };
    x += width + spacing;
    lineHeight = Math.max(lineHeight, height);
    return position;
  });

  return { positions, height: y + lineHeight };
}
