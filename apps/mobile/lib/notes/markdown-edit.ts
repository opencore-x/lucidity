export type TextSelection = { start: number; end: number };
export type MarkdownAction = 'heading' | 'bold' | 'list' | 'link' | 'code';

/** TextInput offsets and JavaScript slices both use UTF-16 offsets. */
export function insertMarkdown(text: string, range: TextSelection, action: MarkdownAction) {
  const start = Math.max(0, Math.min(range.start, text.length));
  const end = Math.max(start, Math.min(range.end, text.length));
  const selected = text.slice(start, end);
  if (action === 'heading' || action === 'list') {
    const lineStart = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
    const prefix = action === 'heading' ? '## ' : '- ';
    return {
      text: text.slice(0, lineStart) + prefix + text.slice(lineStart),
      selection: { start: start + prefix.length, end: end + prefix.length },
    };
  }
  const marker = action === 'bold' ? '**' : '`';
  const value = selected || (action === 'link' ? 'link text' : 'text');
  const inserted = action === 'link' ? `[${value}](https://)` : marker + value + marker;
  const selectionStart = action === 'link' ? start + value.length + 3 : start + marker.length;
  return {
    text: text.slice(0, start) + inserted + text.slice(end),
    selection: {
      start: selectionStart,
      end: selectionStart + (action === 'link' ? 8 : value.length),
    },
  };
}
