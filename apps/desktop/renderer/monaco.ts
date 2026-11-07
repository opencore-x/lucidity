import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import CssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
import TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
self.MonacoEnvironment = {
  getWorker(_moduleId, label) {
    if (label === 'json') return new JsonWorker();
    if (['css', 'scss', 'less'].includes(label)) return new CssWorker();
    if (['html', 'handlebars', 'razor'].includes(label))
      return new HtmlWorker();
    if (['typescript', 'javascript'].includes(label)) return new TsWorker();
    return new EditorWorker();
  },
};
monaco.editor.defineTheme('lucidity', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '7E8986' },
    { token: 'string', foreground: 'BCD6AF' },
    { token: 'keyword', foreground: 'C4B5DE' },
    { token: 'number', foreground: 'DDBA91' },
  ],
  colors: {
    'editor.background': '#191C1F',
    'editor.foreground': '#DADEE1',
    'editorLineNumber.foreground': '#5E686F',
    'editorLineNumber.activeForeground': '#C9CED1',
    'editor.selectionBackground': '#7C3AED40',
    'editor.lineHighlightBackground': '#1F2327',
    'editorCursor.foreground': '#BDA7FF',
    'editorIndentGuide.background1': '#2A3035',
    'editorWidget.background': '#23282C',
    'editorWidget.border': '#3A4146',
    'editor.findMatchBackground': '#7C3AED66',
    'diffEditor.insertedTextBackground': '#6FA88625',
    'diffEditor.removedTextBackground': '#C8787825',
  },
});
monaco.editor.setTheme('lucidity');
monaco.typescript.typescriptDefaults.setCompilerOptions({
  target: monaco.typescript.ScriptTarget.ESNext,
  module: monaco.typescript.ModuleKind.ESNext,
  moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs,
  jsx: monaco.typescript.JsxEmit.ReactJSX,
  allowJs: true,
  allowNonTsExtensions: true,
  esModuleInterop: true,
  strict: true,
});
monaco.typescript.typescriptDefaults.setEagerModelSync(true);
const languages: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  md: 'markdown',
  css: 'css',
  scss: 'scss',
  html: 'html',
  yml: 'yaml',
  yaml: 'yaml',
  py: 'python',
  rs: 'rust',
  go: 'go',
  swift: 'swift',
  sh: 'shell',
  zsh: 'shell',
  sql: 'sql',
  toml: 'ini',
};
export const languageFor = (file: string) =>
  languages[file.split('.').pop() || ''] ||
  (file.endsWith('Dockerfile') ? 'dockerfile' : 'plaintext');
export { monaco };
