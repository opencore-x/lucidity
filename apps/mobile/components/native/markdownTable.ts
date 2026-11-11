import type { MarkdownItToken } from 'markdown-it';

export type TableAlignment = 'left' | 'center' | 'right';
export type TableRow = {
  header: boolean;
  cells: { inline?: MarkdownItToken; alignment: TableAlignment }[];
};

// Equal column widths keep independent native rows aligned. Cells wrap vertically;
// the table scrolls horizontally without imposing a fixed height on long replies.
export const TABLE_COLUMN_WIDTH = 220;

export function markdownTableRows(tokens: MarkdownItToken[]): TableRow[] {
  const rows: TableRow[] = [];
  let row: TableRow | undefined;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === 'tr_open') {
      row = { header: false, cells: [] };
      rows.push(row);
    } else if (token.type === 'tr_close') {
      row = undefined;
    } else if (row && (token.type === 'th_open' || token.type === 'td_open')) {
      row.header ||= token.type === 'th_open';
      const style = token.attrs?.find(([name]) => name === 'style')?.[1];
      const alignment = /text-align:\s*(left|center|right)/.exec(style ?? '')?.[1] as TableAlignment | undefined;
      row.cells.push({
        inline: tokens[i + 1]?.type === 'inline' ? tokens[i + 1] : undefined,
        alignment: alignment ?? 'left',
      });
    }
  }
  return rows;
}
