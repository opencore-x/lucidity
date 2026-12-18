import { useEffect, useRef } from 'react';
import type { FileDiff } from '../src/protocol';
import { type BufferRecord, modelFor } from './buffers';
import { languageFor, monaco } from './monaco';

export function findInCodeEditor() {
  const visible = monaco.editor.getEditors().filter(editor => editor.getContainerDomNode().getClientRects().length);
  const target = visible.find(editor => editor.hasWidgetFocus()) ??
    visible.find(editor => !editor.getOption(monaco.editor.EditorOption.inDiffEditor)) ?? visible.at(-1);
  void target?.getAction('actions.find')?.run();
}
export interface SelectionContext {
  path: string;
  text: string;
  version: string;
  start: number;
  end: number;
}
export function CodeEditor({
  buffer,
  active = true,
  location,
  onSelection,
  onPosition,
}: {
  buffer: BufferRecord;
  active?: boolean;
  location?: { line: number; column: number; key: number };
  onSelection: (context: SelectionContext) => void;
  onPosition: (value: string) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const latest = useRef({ buffer, onSelection, onPosition });
  latest.current = { buffer, onSelection, onPosition };
  useEffect(() => {
    const instance = monaco.editor.create(element.current!, {
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 14,
      lineHeight: 23,
      fontFamily: '"Geist Mono", "SF Mono", Menlo, Consolas, monospace',
      fontLigatures: true,
      padding: { top: 14, bottom: 20 },
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      renderLineHighlight: 'line',
      overviewRulerBorder: false,
      folding: true,
      bracketPairColorization: { enabled: true },
      tabSize: 2,
      wordWrap: 'off',
    });
    editor.current = instance;
    instance.addAction({
      id: 'lucidity.ask-selection',
      label: 'Ask agent about selection',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 0,
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyL],
      run: () => {
        const selected = instance.getSelection();
        const model = instance.getModel();
        if (!selected || !model || selected.isEmpty()) return;
        const b = latest.current.buffer;
        latest.current.onSelection({
          path: b.path,
          text: model.getValueInRange(selected),
          version: b.version,
          start: selected.startLineNumber,
          end: selected.endLineNumber,
        });
      },
    });
    instance.onDidChangeCursorPosition((event) =>
      latest.current.onPosition(
        `Ln ${event.position.lineNumber}, Col ${event.position.column}`,
      ),
    );
    return () => {
      instance.dispose();
      editor.current = null;
    };
  }, []);
  useEffect(() => {
    const instance = editor.current!;
    instance.setModel(modelFor(buffer));
    if (buffer.view) instance.restoreViewState(buffer.view);
    return () => {
      buffer.view = instance.saveViewState();
    };
  }, [buffer.key]);
  useEffect(() => { if (active && !document.querySelector('dialog[open]')) editor.current?.focus(); }, [active, buffer.key]);
  useEffect(() => {
    if (!location || !editor.current) return;
    editor.current.setPosition({
      lineNumber: location.line,
      column: location.column,
    });
    editor.current.revealLineInCenter(location.line);
    if (active && !document.querySelector('dialog[open]')) editor.current.focus();
  }, [buffer.key, location?.key]);
  return (
    <div
      className="monaco-host"
      ref={element}
      aria-label={`Code editor: ${buffer.path}`}
    />
  );
}
export function DiffEditor({ diff }: { diff: FileDiff }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const original = monaco.editor.createModel(
      diff.before,
      languageFor(diff.path),
    );
    const modified = monaco.editor.createModel(
      diff.after,
      languageFor(diff.path),
    );
    const instance = monaco.editor.createDiffEditor(element.current!, {
      automaticLayout: true,
      readOnly: true,
      renderSideBySide: false,
      minimap: { enabled: false },
      fontSize: 14,
      lineHeight: 23,
      scrollBeyondLastLine: false,
      padding: { top: 12 },
      fontFamily: '"Geist Mono", "SF Mono", Menlo, Consolas, monospace',
    });
    instance.setModel({ original, modified });
    return () => {
      instance.dispose();
      original.dispose();
      modified.dispose();
    };
  }, [diff]);
  return (
    <div
      className="monaco-host"
      ref={element}
      aria-label={`Diff: ${diff.path}`}
    />
  );
}
