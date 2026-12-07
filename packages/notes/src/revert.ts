/** Replace base lines [start, end) with `lines`. */
interface Hunk {
  start: number;
  end: number;
  lines: string[];
}

const MAX_CELLS = 4_000_000;

function diffLines(base: string[], next: string[]): Hunk[] {
  let head = 0;
  while (head < base.length && head < next.length && base[head] === next[head])
    head++;
  let tail = 0;
  while (
    tail < base.length - head &&
    tail < next.length - head &&
    base[base.length - 1 - tail] === next[next.length - 1 - tail]
  )
    tail++;
  const a = base.slice(head, base.length - tail);
  const b = next.slice(head, next.length - tail);
  if (!a.length && !b.length) return [];
  // Too large to align line by line: one hunk, so any later edit inside it conflicts.
  if ((a.length + 1) * (b.length + 1) > MAX_CELLS)
    return [{ start: head, end: head + a.length, lines: b }];

  const width = b.length + 1;
  const common = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i * width + j] =
        a[i] === b[j]
          ? common[(i + 1) * width + j + 1]! + 1
          : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);

  const hunks: Hunk[] = [];
  let open: Hunk | undefined;
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      open = undefined;
      i++;
      j++;
      continue;
    }
    if (!open)
      hunks.push((open = { start: head + i, end: head + i, lines: [] }));
    if (
      j >= b.length ||
      (i < a.length &&
        common[(i + 1) * width + j]! >= common[i * width + j + 1]!)
    ) {
      open.end++;
      i++;
    } else {
      open.lines.push(b[j]!);
      j++;
    }
  }
  return hunks;
}

const identical = (a: Hunk, b: Hunk) =>
  a.start === b.start &&
  a.end === b.end &&
  a.lines.length === b.lines.length &&
  a.lines.every((line, i) => line === b.lines[i]);

const collide = (a: Hunk, b: Hunk) =>
  (a.start < b.end && b.start < a.end) ||
  // Two insertions at one point have no knowable order.
  (a.start === a.end && b.start === b.end && a.start === b.start);

/**
 * Reverse the change `before` -> `after` inside `current`, keeping every edit made
 * since. Returns null when a later edit touches the same lines.
 */
export function revertChange(
  before: string,
  after: string,
  current: string,
): string | null {
  if (current === after) return before;
  const base = after.split('\n');
  const later = diffLines(base, current.split('\n'));
  const undo = diffLines(base, before.split('\n')).filter(
    (hunk) => !later.some((other) => identical(hunk, other)),
  );
  if (undo.some((hunk) => later.some((other) => collide(hunk, other))))
    return null;

  const parts: string[][] = [];
  let at = 0;
  for (const hunk of [...later, ...undo].sort(
    (a, b) => a.start - b.start || a.end - b.end,
  )) {
    parts.push(base.slice(at, hunk.start), hunk.lines);
    at = hunk.end;
  }
  parts.push(base.slice(at));
  return parts.flat().join('\n');
}
