import * as React from 'react';

/** Keep the rendered window's head while someone is reading history. As new
 * rows arrive, trimming from the head would change every visible row's offset. */
export function useTranscriptRows<Row extends { id: string }>(
  rows: Row[], limit: number, session: string, keepStart: boolean,
) {
  const previous = React.useRef<{ session: string; firstId?: string } | undefined>(undefined);
  const firstId = previous.current?.session === session ? previous.current.firstId : undefined;
  const previousStart = firstId === undefined ? -1 : rows.findIndex(row => row.id === firstId);
  const windowStart = Math.max(0, rows.length - limit);
  const start = keepStart && previousStart >= 0 ? Math.min(windowStart, previousStart) : windowStart;
  const shown = start ? rows.slice(start) : rows;
  const first = shown[0]?.id;
  React.useLayoutEffect(() => {
    previous.current = { session, firstId: first };
  }, [first, session]);
  return { shown, earlierCount: Math.max(0, previousStart - start) };
}
