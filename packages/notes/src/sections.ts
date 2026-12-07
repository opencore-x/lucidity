export interface NoteRange {
  heading?: string;
  /** 1-based, inclusive. */
  startLine?: number;
  endLine?: number;
}

export interface NotePart {
  content: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  heading?: string;
}

interface Heading {
  index: number;
  level: number;
  text: string;
}

/** ATX headings, ignoring frontmatter and fenced code. */
function headings(lines: string[]): Heading[] {
  const found: Heading[] = [];
  let start = 0;
  if (lines[0]?.trimEnd() === '---') {
    const close = lines.findIndex(
      (line, i) => i > 0 && line.trimEnd() === '---',
    );
    if (close > 0) start = close + 1;
  }
  let fence = '';
  for (let index = start; index < lines.length; index++) {
    const line = lines[index]!.trimEnd();
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1]!.startsWith(fence) && !mark[2]!.trim()) fence = '';
      continue;
    }
    if (mark) {
      fence = mark[1]!;
      continue;
    }
    const heading = /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(line);
    if (heading)
      found.push({
        index,
        level: heading[1]!.length,
        text: heading[2]!.replace(/[ \t]+#+$/, '').trim(),
      });
  }
  return found;
}

/** Select a heading's section or a line range, keeping the original bytes. */
export function notePart(content: string, range: NoteRange): NotePart {
  const lines = content.split(/(?<=\n)/);
  const totalLines = lines.length;
  const slice = (startLine: number, endLine: number) => ({
    content: lines.slice(startLine - 1, endLine).join(''),
    startLine,
    endLine,
    totalLines,
  });

  if (range.heading !== undefined) {
    if (range.startLine !== undefined || range.endLine !== undefined)
      throw new Error('choose a heading or a line range, not both');
    const wanted = range.heading.trim();
    const marked = /^(#{1,6})[ \t]+(.*)$/.exec(wanted);
    const text = (marked ? marked[2]! : wanted).trim().toLowerCase();
    const all = headings(lines);
    const matches = all.filter(
      (item) =>
        item.text.toLowerCase() === text &&
        (!marked || item.level === marked[1]!.length),
    );
    if (matches.length === 0)
      throw new Error(
        all.length
          ? `heading not found. This note has: ${all
              .slice(0, 30)
              .map((item) => `${'#'.repeat(item.level)} ${item.text}`)
              .join(' | ')}`
          : 'heading not found. This note has no headings.',
      );
    if (matches.length > 1)
      throw new Error(
        `heading appears ${matches.length} times, at lines ${matches
          .map((item) => item.index + 1)
          .join(', ')}. Read a line range instead.`,
      );
    const match = matches[0]!;
    const next = all.find(
      (item) => item.index > match.index && item.level <= match.level,
    );
    return {
      ...slice(match.index + 1, next ? next.index : totalLines),
      heading: match.text,
    };
  }

  const startLine = range.startLine ?? 1;
  const endLine = Math.min(range.endLine ?? totalLines, totalLines);
  if (startLine > totalLines)
    throw new Error(
      `startLine is past the end; the note has ${totalLines} lines`,
    );
  if (endLine < startLine)
    throw new Error('endLine must not be before startLine');
  return slice(startLine, endLine);
}
