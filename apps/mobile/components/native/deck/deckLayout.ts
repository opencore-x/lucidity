/**
 * Deck geometry, shared by both platforms.
 *
 * Separate from `Deck.tsx` because `Deck.android.tsx` cannot import `./Deck` without
 * resolving to itself through Metro's platform extension.
 */

/** Width : height. Portrait, because a card should own the screen above the fold, and at 4:3
 *  it left a dead band under the shortcut row. */
export const DECK_ASPECT = 3 / 4;

/** Fixed height for the visible card width; shorter screens scroll instead of squashing it. */
export function preferredDeckHeight(width: number): number {
  return Math.round(width / DECK_ASPECT);
}

/** Room for navigation and the column controls is excluded by the caller. */
export function shelfGeometry(
  width: number,
  availableHeight: number,
  fontScale: number,
  count: number
) {
  const rows = availableHeight >= 600 && fontScale < 1.3 ? 2 : 1;
  const minimumWidth = fontScale >= 1.3 ? 360 : 280;
  const cardWidth = Math.round(
    Math.min(
      width - 32,
      Math.max(
        minimumWidth,
        Math.min(340, ((availableHeight - (rows - 1) * 16) / rows) * DECK_ASPECT)
      )
    )
  );
  const cardHeight = preferredDeckHeight(cardWidth);
  const stride = cardWidth + 16;
  const columns = Math.ceil(count / rows);
  return {
    width,
    rows,
    cardWidth,
    cardHeight,
    stride,
    columns,
    height: rows * cardHeight + (rows - 1) * 16,
    contentWidth: Math.max(width, columns * stride + 16),
  };
}

export function shelfAnchorOffset(
  ids: string[],
  anchor: string | undefined,
  geometry: ReturnType<typeof shelfGeometry>
) {
  const index = Math.max(0, ids.indexOf(anchor ?? ''));
  return Math.min(
    Math.floor(index / geometry.rows) * geometry.stride,
    Math.max(0, geometry.contentWidth - geometry.width)
  );
}
