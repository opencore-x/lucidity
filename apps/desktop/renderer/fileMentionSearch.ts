/** A mention starts at a word boundary, never inside an email address. */
export function fileMentionQuery(text: string, caret: number) {
  const match = /(?:^|[\s(])@([^\s@"`<>]*)$/.exec(text.slice(0, caret));
  return match ? { query: match[1], start: caret - match[1].length - 1, end: caret } : null;
}

export function matchingFiles(paths: readonly string[], query: string, limit = 50): string[] {
  const needle = query.toLocaleLowerCase();
  return paths.map(path => {
    const name = path.slice(path.lastIndexOf('/') + 1).toLocaleLowerCase();
    const lower = path.toLocaleLowerCase();
    const rank = name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(needle) ? 2 : lower.includes(needle) ? 3 : 4;
    return { path, rank };
  }).filter(item => item.rank < 4)
    .sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit).map(item => item.path);
}

export function fileMentionText(path: string): string {
  return `@${/[\s"\\`<>]/.test(path) ? JSON.stringify(path) : path}`;
}
