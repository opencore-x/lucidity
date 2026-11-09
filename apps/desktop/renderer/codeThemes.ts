import type { editor } from 'monaco-editor';

export type CodeTheme = 'lucidity' | 'dracula';
export const codeThemeKey = 'lucidity.code-theme.v1';
export const codeThemeNames: Record<CodeTheme, string> = {
  lucidity: 'Lucidity Dark',
  dracula: 'Dracula',
};
export function readCodeTheme(): CodeTheme {
  try {
    return localStorage.getItem(codeThemeKey) === 'dracula'
      ? 'dracula'
      : 'lucidity';
  } catch {
    return 'lucidity';
  }
}
export const codeThemes: Record<CodeTheme, editor.IStandaloneThemeData> = {
  lucidity: {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '7E8986' },
      { token: 'string', foreground: 'BCD6AF' },
      { token: 'keyword', foreground: 'C4B5DE' },
      { token: 'number', foreground: 'DDBA91' },
    ],
    colors: {
      'editor.background': '#151515',
      'editor.foreground': '#DADEE1',
      'editorLineNumber.foreground': '#5E686F',
      'editorLineNumber.activeForeground': '#C9CED1',
      'editor.selectionBackground': '#7C3AED40',
      'editor.lineHighlightBackground': '#1D1D1D',
      'editorCursor.foreground': '#BDA7FF',
      'editorIndentGuide.background1': '#303030',
      'editorWidget.background': '#252525',
      'editorWidget.border': '#414141',
      'editor.findMatchBackground': '#7C3AED66',
      'diffEditor.insertedTextBackground': '#6FA88625',
      'diffEditor.removedTextBackground': '#C8787825',
    },
  },
  // Palette: https://draculatheme.com/contribute
  dracula: {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '', foreground: 'F8F8F2' },
      { token: 'comment', foreground: '6272A4', fontStyle: 'italic' },
      { token: 'string', foreground: 'F1FA8C' },
      { token: 'string.escape', foreground: 'FF79C6' },
      { token: 'keyword', foreground: 'FF79C6' },
      { token: 'keyword.operator', foreground: 'FF79C6' },
      { token: 'number', foreground: 'BD93F9' },
      { token: 'type', foreground: '8BE9FD' },
      { token: 'type.identifier', foreground: '8BE9FD' },
      { token: 'identifier', foreground: 'F8F8F2' },
      { token: 'delimiter', foreground: 'F8F8F2' },
      { token: 'tag', foreground: 'FF79C6' },
      { token: 'attribute.name', foreground: '50FA7B' },
      { token: 'attribute.value', foreground: 'F1FA8C' },
      { token: 'regexp', foreground: 'FFB86C' },
      { token: 'invalid', foreground: 'FF5555' },
    ],
    colors: {
      'editor.background': '#282A36',
      'editor.foreground': '#F8F8F2',
      'editorLineNumber.foreground': '#6272A4',
      'editorLineNumber.activeForeground': '#F8F8F2',
      'editor.selectionBackground': '#44475A',
      'editor.inactiveSelectionBackground': '#44475A80',
      'editor.lineHighlightBackground': '#44475A50',
      'editorCursor.foreground': '#F8F8F2',
      'editorIndentGuide.background1': '#44475A',
      'editorIndentGuide.activeBackground1': '#6272A4',
      'editorWidget.background': '#282A36',
      'editorWidget.border': '#6272A4',
      'editor.findMatchBackground': '#FFB86C50',
      'editor.findMatchHighlightBackground': '#FFB86C25',
      'editorBracketHighlight.foreground1': '#FF79C6',
      'editorBracketHighlight.foreground2': '#8BE9FD',
      'editorBracketHighlight.foreground3': '#50FA7B',
      'editorBracketHighlight.foreground4': '#BD93F9',
      'editorBracketHighlight.foreground5': '#FFB86C',
      'editorBracketHighlight.foreground6': '#F1FA8C',
      'diffEditor.insertedTextBackground': '#50FA7B25',
      'diffEditor.removedTextBackground': '#FF555525',
      'diffEditor.insertedLineBackground': '#50FA7B12',
      'diffEditor.removedLineBackground': '#FF555512',
    },
  },
};
