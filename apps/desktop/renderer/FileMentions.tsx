import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $getSelection, $isRangeSelection, $isTextNode, COMMAND_PRIORITY_CRITICAL,
  KEY_ARROW_DOWN_COMMAND, KEY_ARROW_UP_COMMAND, KEY_ENTER_COMMAND, KEY_ESCAPE_COMMAND, KEY_TAB_COMMAND,
} from 'lexical';
import { File, FileCode2, FileImage, FileText, FileSpreadsheet, FileArchive, FileBadge } from 'lucide-react';
import type { FileIndex } from '../src/protocol';
import { api, errorText } from './api';
import { fileIndexes } from './fileResources';
import { fileMentionQuery, fileMentionText, matchingFiles } from './fileMentionSearch';

type Mention = NonNullable<ReturnType<typeof fileMentionQuery>> & { key: string };
function currentMention(): Mention | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed() || selection.anchor.type !== 'text') return null;
  const node = selection.anchor.getNode();
  if (!$isTextNode(node)) return null;
  const match = fileMentionQuery(node.getTextContent(), selection.anchor.offset);
  return match ? { ...match, key: node.getKey() } : null;
}
function FileIcon({ name }: { name: string }) {
  const Icon = /^(license|copying|notice)(\.|$)/i.test(name) ? FileBadge
    : /\.(png|jpe?g|gif|svg|webp|ico|heic)$/i.test(name) ? FileImage
    : /\.(csv|xlsx?|tsv)$/i.test(name) ? FileSpreadsheet
    : /\.(zip|tar|gz|7z)$/i.test(name) ? FileArchive
    : /\.(tsx?|jsx?|py|rs|go|c|cpp|h|swift|kt|css|html|json|ya?ml|sh)$/i.test(name) ? FileCode2
    : /\.(md|txt|pdf|docx?)$/i.test(name) || /^(readme|changelog)/i.test(name) ? FileText : File;
  return <Icon size={15} aria-hidden="true" />;
}

export function FileMentions({ workspaceId, available }: { workspaceId?: string; available: boolean }) {
  const [editor] = useLexicalComposerContext();
  const [match, setMatch] = useState<Mention | null>(null);
  const [index, setIndex] = useState(0);
  const [files, setFiles] = useState<FileIndex>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const dismissed = useRef('');
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const signature = (value: Mention | null) => value ? JSON.stringify(value) : '';
  useEffect(() => editor.registerUpdateListener(({ editorState }) => {
    const next = editor.isEditable() && !editor.isComposing() && editor.getRootElement()?.contains(document.activeElement) ? editorState.read(currentMention) : null;
    const key = signature(next);
    if (key !== dismissed.current) dismissed.current = '';
    setMatch(current => signature(current) === key ? current : next);
  }), [editor]);
  const open = !!match && !!workspaceId && signature(match) !== dismissed.current;
  useEffect(() => {
    if (!open || !workspaceId || !available) return;
    let active = true;
    setError(''); setFiles(fileIndexes.peek(workspaceId));
    void fileIndexes.load(workspaceId, () => api.request('files', { workspaceId }), retry ? 0 : 30_000)
      .then(value => { if (active) setFiles(value); }, cause => { if (active) setError(errorText(cause)); });
    return () => { active = false; };
  }, [open, workspaceId, available, retry]);
  const matches = useMemo(() => available ? matchingFiles(files?.paths ?? [], match?.query ?? '') : [], [available, files, match?.query]);
  useEffect(() => { setIndex(0); }, [match?.query, files]);
  const selected = Math.min(index, Math.max(0, matches.length - 1));
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [selected, matches]);
  const close = () => { dismissed.current = signature(match); setMatch(null); };
  const choose = (path: string) => {
    editor.update(() => {
      const current = currentMention();
      const selection = $getSelection();
      if (!current || signature(current) !== signature(match) || !$isRangeSelection(selection)) return;
      const node = selection.anchor.getNode();
      if (!$isTextNode(node)) return;
      selection.setTextNodeRange(node, current.start, node, current.end);
      selection.insertText(`${fileMentionText(path)} `);
    });
    close(); editor.focus();
  };
  const latest = useRef({ open, matches, selected, choose, close });
  latest.current = { open, matches, selected, choose, close };
  useEffect(() => {
    const move = (event: KeyboardEvent, delta: number) => {
      const state = latest.current;
      if (!state.open || event.isComposing || editor.isComposing()) return false;
      event.preventDefault();
      if (state.matches.length) setIndex((state.selected + delta + state.matches.length) % state.matches.length);
      return true;
    };
    const accept = (event: KeyboardEvent | null) => {
      const state = latest.current;
      if (!state.open || !event || event.isComposing || editor.isComposing() || event.shiftKey || event.metaKey || event.ctrlKey) return false;
      event.preventDefault();
      const path = state.matches[state.selected];
      if (path) state.choose(path);
      return true;
    };
    const cleanups = [
      editor.registerCommand(KEY_ARROW_DOWN_COMMAND, event => move(event, 1), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_ARROW_UP_COMMAND, event => move(event, -1), COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_ENTER_COMMAND, accept, COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_TAB_COMMAND, accept, COMMAND_PRIORITY_CRITICAL),
      editor.registerCommand(KEY_ESCAPE_COMMAND, event => {
        if (!latest.current.open) return false;
        event.preventDefault(); event.stopPropagation(); latest.current.close(); return true;
      }, COMMAND_PRIORITY_CRITICAL),
    ];
    return () => cleanups.forEach(cleanup => cleanup());
  }, [editor]);
  useEffect(() => {
    const root = editor.getRootElement();
    if (!root) return;
    if (open) {
      root.setAttribute('aria-controls', listId);
      root.setAttribute('aria-autocomplete', 'list');
      if (matches.length) root.setAttribute('aria-activedescendant', `${listId}-${selected}`);
      else root.removeAttribute('aria-activedescendant');
    }
    return () => { for (const attribute of ['aria-controls', 'aria-autocomplete', 'aria-activedescendant']) root.removeAttribute(attribute); };
  }, [editor, open, listId, selected, matches.length]);
  useEffect(() => {
    const root = editor.getRootElement();
    const blur = () => { dismissed.current = ''; setMatch(null); };
    root?.addEventListener('blur', blur);
    return () => root?.removeEventListener('blur', blur);
  }, [editor]);
  if (!open) return null;
  return <div className="file-mentions" onMouseDown={event => event.preventDefault()}>
    <div id={listId} ref={list} role="listbox" aria-label="Workspace files">
      {available && matches.map((path, i) => {
        const slash = path.lastIndexOf('/'), name = path.slice(slash + 1), directory = path.slice(0, slash + 1);
        return <button type="button" role="option" tabIndex={-1} id={`${listId}-${i}`} key={path}
          aria-selected={i === selected} title={path} onMouseEnter={() => setIndex(i)} onClick={() => choose(path)}>
          <FileIcon name={name} /><span className="file-mention-name">{name}</span><span className="file-mention-path">{directory}</span>
        </button>;
      })}
    </div>
    {!available ? <p role="status">Connect to your updated computer to browse workspace files.</p>
      : error ? <p role="status">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button></p>
      : !files ? <p role="status">Loading files…</p>
      : !matches.length ? <p role="status">No matching files.</p> : null}
    {available && files?.truncated && <p className="file-mentions-hint">Showing the indexed portion of this workspace.</p>}
  </div>;
}
