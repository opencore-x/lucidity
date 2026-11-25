/** Positions are relative to the overflow trigger, with labels kept upright. */
export function menuFanGeometry(
  count: number,
  anchorX: number,
  availableHeight: number,
  fontScale = 1
) {
  const rowHeight = Math.max(48, Math.ceil(36 * fontScale + 16));
  const gap = 8;
  const curve = 28;
  const contentHeight = count * (rowHeight + gap) - gap;
  const height = Math.min(contentHeight, Math.max(rowHeight, availableHeight));
  return {
    width: anchorX + 24 + curve,
    curve,
    rowHeight,
    gap,
    height,
    scroll: contentHeight > height,
    // A shallow curve, not rotated text or overlapping touch targets.
    offsets: Array.from({ length: count }, (_, index) =>
      Math.round(curve * Math.pow((count - 1 - index) / Math.max(1, count - 1), 1.6))
    ),
  };
}
