import type { MessageReplyAvailability } from '../src/messageReplyAvailability';
import { createContext, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useMemo, useState, type ReactNode, type Ref } from 'react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import {
  $createParagraphNode, $createTextNode, $getRoot, $getNodeByKey,
  $isElementNode, $isTextNode, $insertNodes, $getSelection, $setSelection, $isRangeSelection, $getAdjacentNode, DecoratorNode, RootNode,
  CLEAR_HISTORY_COMMAND, COMMAND_PRIORITY_HIGH, HISTORY_PUSH_TAG, KEY_ENTER_COMMAND, PASTE_COMMAND,
  type EditorState, type LexicalNode, type NodeKey, type SerializedLexicalNode, type RangeSelection, type PointType,
} from 'lexical';
import { FileImage, FileText, X } from 'lucide-react';
import { isComposerDocument, type ComposerAttachment } from './composerFiles';
import { ImageHoverPreview } from './ImageHoverPreview';
import { FileMentions } from './FileMentions';
import { ComposerMessageTag, type MessageTag } from './MessageTag';
import { INLINE_TEXT_LIMIT, pastedTextFile, readPastedText } from './pastedText';

export interface ComposerEditorHandle { focus(): void }
type ImageWithPosition = ComposerAttachment & { offset?: number };
type ImageJSON = SerializedLexicalNode & { image: ImageWithPosition };
const AttachmentLocked = createContext(false);
const TagScope = createContext<{ workspaceId: string; availability: MessageReplyAvailability }>({ workspaceId: '', availability: 'checking' });
const SYNC_DRAFT = 'sync-composer-draft';
const MAX_ATTACHMENT_NAME_LENGTH = 50;
const attachmentNameSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

class ImageNode extends DecoratorNode<ReactNode> {
  __image: ImageWithPosition;
  static getType() { return 'composer-image'; }
  static clone(node: ImageNode) { return new ImageNode(node.__image, node.__key); }
  constructor(image: ImageWithPosition, key?: NodeKey) { super(key); this.__image = image; }
  createDOM() { const span = document.createElement('span'); span.className = 'composer-image-node'; return span; }
  updateDOM() { return false; }
  isInline() { return true; }
  getTextContent() { return ''; }
  exportJSON(): ImageJSON { return { ...super.exportJSON(), type: 'composer-image', version: 1, image: this.__image }; }
  static importJSON(value: ImageJSON) { return new ImageNode(value.image); }
  decorate() { return <ImageChip image={this.__image} nodeKey={this.getKey()} />; }
}

function ImageChip({ image, nodeKey }: { image: ComposerAttachment; nodeKey: NodeKey }) {
  const [editor] = useLexicalComposerContext();
  const locked = useContext(AttachmentLocked);
  const document = isComposerDocument(image);
  const pasted = useMemo(() => isComposerDocument(image) ? readPastedText(image) : undefined, [image]);
  const [expanded, setExpanded] = useState(false);
  const Icon = document ? FileText : FileImage;
  const characters = Array.from(attachmentNameSegmenter.segment(image.name), part => part.segment);
  const name = characters.length > MAX_ATTACHMENT_NAME_LENGTH
    ? `${characters.slice(0, MAX_ATTACHMENT_NAME_LENGTH - 1).join('')}…`
    : image.name;
  const chip = <span className="composer-image" data-attachment-kind={document ? 'file' : 'image'}>
    <Icon size={15} className="composer-image-icon" aria-hidden="true" />
    <span className="composer-image-name" title={image.name}>{name}</span>
    <button type="button" className="icon-button" disabled={locked} aria-label={`Remove ${image.name}`} onClick={() => {
      if (!editor.isEditable()) return;
      editor.update(() => { $getNodeByKey(nodeKey)?.remove(); }, { tag: HISTORY_PUSH_TAG });
      editor.focus();
    }}><X size={12} /></button>
  </span>;
  if (pasted !== undefined) return <span className="composer-pasted-text">
    {chip}<span className={`pasted-text-preview${expanded ? ' expanded' : ''}`}>{pasted}</span>
    <button type="button" className="message-expand" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {expanded ? 'Show less' : `${pasted.length.toLocaleString()} characters · Read more`}
    </button>
  </span>;
  return document ? chip : <ImageHoverPreview src={`data:${image.mediaType};base64,${image.dataBase64}`}>{chip}</ImageHoverPreview>;
}

class MessageTagNode extends DecoratorNode<ReactNode> {
  __tag: MessageTag;
  static getType() { return 'composer-message-tag'; }
  static clone(node: MessageTagNode) { return new MessageTagNode(node.__tag, node.__key); }
  constructor(tag: MessageTag, key?: NodeKey) { super(key); this.__tag = tag; }
  createDOM() { return document.createElement('span'); }
  updateDOM() { return false; }
  isInline() { return true; }
  getTextContent() { return ''; }
  exportJSON() { return { ...super.exportJSON(), type: 'composer-message-tag', version: 1, tag: this.__tag }; }
  static importJSON(value: SerializedLexicalNode & { tag: MessageTag }) { return new MessageTagNode(value.tag); }
  decorate() { return <TagChip tag={this.__tag} nodeKey={this.getKey()} />; }
}

function TagChip({ tag, nodeKey }: { tag: MessageTag; nodeKey: NodeKey }) {
  const [editor] = useLexicalComposerContext();
  const locked = useContext(AttachmentLocked);
  const scope = useContext(TagScope);
  return <ComposerMessageTag {...scope} tag={tag} disabled={locked}
    onChange={next => editor.update(() => {
      const node = $getNodeByKey(nodeKey);
      if (node instanceof MessageTagNode && node.__tag.id === next.id) node.getWritable().__tag = next;
    })}
    onRemove={() => {
      if (!editor.isEditable()) return;
      editor.update(() => { $getNodeByKey(nodeKey)?.remove(); }, { tag: HISTORY_PUSH_TAG });
      editor.focus();
    }} />;
}

function attachmentNodes(): (ImageNode | MessageTagNode)[] {
  const result: (ImageNode | MessageTagNode)[] = [];
  const visit = (node: LexicalNode) => {
    if (node instanceof ImageNode || node instanceof MessageTagNode) result.push(node);
    else if ($isElementNode(node)) node.getChildren().forEach(visit);
  };
  visit($getRoot());
  return result;
}

function readDraft() {
  let text = '';
  let tag: MessageTag | undefined;
  const images: ImageWithPosition[] = [];
  const visit = (node: LexicalNode) => {
    if (node instanceof ImageNode) images.push({ ...node.__image, offset: text.length });
    else if (node instanceof MessageTagNode) tag = { ...node.__tag, offset: text.length };
    else if ($isElementNode(node)) node.getChildren().forEach(visit);
    else text += node.getTextContent();
  };
  $getRoot().getChildren().forEach((node, index) => { if (index) text += '\n\n'; visit(node); });
  return { text, images, tag };
}

function replaceDraft(text: string, images: ImageWithPosition[], tag?: MessageTag) {
  const paragraph = $createParagraphNode();
  let offset = 0;
  const nodes = images.map(image => ({ offset: image.offset ?? text.length, node: new ImageNode(image) as ImageNode | MessageTagNode }));
  if (tag) nodes.push({ offset: tag.offset ?? 0, node: new MessageTagNode(tag) });
  for (const item of nodes.sort((a, b) => a.offset - b.offset)) {
    const next = Math.max(offset, Math.min(text.length, item.offset));
    if (next > offset) paragraph.append($createTextNode(text.slice(offset, next)));
    paragraph.append(item.node);
    offset = next;
  }
  if (offset < text.length) paragraph.append($createTextNode(text.slice(offset)));
  $getRoot().clear().append(paragraph);
}

function characterBeside(point: PointType, before: boolean): string {
  if (point.type === 'text') {
    const text = point.getNode().getTextContent();
    const at = point.offset + (before ? -1 : 0);
    if (at >= 0 && at < text.length) return text[at];
  }
  const adjacent = $getAdjacentNode(point, before);
  return $isTextNode(adjacent) ? adjacent.getTextContent().slice(before ? -1 : 0, before ? undefined : 1) : '';
}

function insertAttachments(images: ImageWithPosition[], previous: RangeSelection | null) {
  if (previous && $getNodeByKey(previous.focus.key)?.isAttached()) {
    const selection = previous.clone();
    // A file drop inserts at the caret without deleting highlighted draft text.
    selection.anchor.set(selection.focus.key, selection.focus.offset, selection.focus.type);
    $setSelection(selection);
  } else $getRoot().selectEnd();
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return;
  const leading = /\s/.test(characterBeside(selection.anchor, true)) ? [] : [$createTextNode(' ')];
  const reuseSpace = /\s/.test(characterBeside(selection.focus, false));
  const nodes = images.map(image => new ImageNode(image));
  $insertNodes([...leading, ...nodes.flatMap((node, index) =>
    index < nodes.length - 1 || !reuseSpace ? [node, $createTextNode(' ')] : [node])]);
  if (reuseSpace) {
    const next = nodes.at(-1)?.getNextSibling();
    if ($isTextNode(next)) next.select(1, 1);
  }
}

interface Props {
  workspaceId?: string;
  filesAvailable?: boolean;
  tagAvailability?: MessageReplyAvailability;
  tag?: MessageTag;
  ref?: Ref<ComposerEditorHandle>;
  value: string;
  images: ImageWithPosition[];
  placeholder: string;
  readOnly: boolean;
  busy: boolean;
  onChange: (text: string, images: ImageWithPosition[], tag?: MessageTag) => void;
  onSend: (steer: boolean) => void;
  onPasteFiles: (files: File[]) => void;
  onError: (message: string) => void;
}

function Sync({ ref, value, images, tag, readOnly, busy, onChange, onSend, onPasteFiles, onError }: Props) {
  const [editor] = useLexicalComposerContext();
  const lastSelection = useRef<RangeSelection | null>(null);
  const latest = useRef({ onChange, onSend }); latest.current = { onChange, onSend };
  useImperativeHandle(ref, () => ({ focus: () => editor.focus() }), [editor]);
  useEffect(() => { editor.setEditable(!readOnly); }, [editor, readOnly]);
  useEffect(() => editor.registerUpdateListener(({ editorState }) => {
    editorState.read(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) lastSelection.current = selection.clone();
    });
  }), [editor]);
  useEffect(() => editor.registerCommand(PASTE_COMMAND, event => {
    if (!(event instanceof ClipboardEvent) || !editor.isEditable()) return false;
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length) {
      event.preventDefault();
      if (busy) onError('Wait for the current message to finish, then paste again.');
      else onPasteFiles(files);
      return true;
    }
    const text = event.clipboardData?.getData('text/plain');
    if (!text) return false;
    const draft = readDraft();
    if (/^\s*!/.test(draft.text) || (!draft.text.trim() && /^\s*!/.test(text)) ||
      text.length + draft.text.length <= INLINE_TEXT_LIMIT) return false;
    event.preventDefault();
    if (busy) { onError('Wait for the current message to finish, then paste again.'); return true; }
    try {
      if (draft.images.length >= 6) throw new Error('Attach up to 6 files and images per message. Remove an attachment before pasting more text.');
      const file = pastedTextFile(text);
      $insertNodes([new ImageNode(file), $createTextNode(' ')]);
    } catch (cause) { onError(cause instanceof Error ? cause.message : 'Could not attach the pasted text.'); }
    return true;
  }, COMMAND_PRIORITY_HIGH), [editor, busy, onPasteFiles, onError]);
  useEffect(() => editor.registerCommand(KEY_ENTER_COMMAND, event => {
    if (event?.target instanceof HTMLElement && event.target.closest('button')) return true;
    if (!event || event.shiftKey || event.isComposing || editor.isComposing()) return false;
    event.preventDefault();
    latest.current.onSend(event.metaKey || event.ctrlKey);
    return true;
  }, COMMAND_PRIORITY_HIGH), [editor]);
  useLayoutEffect(() => {
    const current = editor.getEditorState().read(readDraft);
    const sameTag = JSON.stringify(current.tag && { ...current.tag, offset: current.tag.offset ?? 0 }) === JSON.stringify(tag && { ...tag, offset: tag.offset ?? 0 });
    if (sameTag && current.text === value && current.images.length === images.length && current.images.every((image, index) => image.id === images[index].id)) return;
    const replace = current.text !== value;
    const removed = current.images.some(image => !images.some(next => next.id === image.id)) || (!!current.tag && !tag);
    editor.update(() => {
      if (replace) {
        lastSelection.current = null;
        replaceDraft(value, images, tag);
        if (editor.getRootElement()?.contains(document.activeElement)) $getRoot().selectEnd();
      } else {
        const nodes = attachmentNodes();
        const tags = nodes.filter((node): node is MessageTagNode => node instanceof MessageTagNode);
        tags.filter(node => node.__tag.id !== tag?.id).forEach(node => node.remove());
        if (tag) {
          const existingTag = tags.find(node => node.__tag.id === tag.id);
          if (existingTag) existingTag.getWritable().__tag = tag;
          else { $getRoot().selectStart(); $insertNodes([new MessageTagNode(tag)]); }
        }
        const existing = nodes.filter((node): node is ImageNode => node instanceof ImageNode);
        existing.filter(node => !images.some(image => image.id === node.__image.id)).forEach(node => node.remove());
        const added = images.filter(image => !existing.some(node => node.__image.id === image.id));
        if (added.length) insertAttachments(added, lastSelection.current);
      }
    }, { tag: replace || removed ? SYNC_DRAFT : HISTORY_PUSH_TAG, discrete: true });
    if (replace || removed) editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
  }, [editor, value, images, tag]);
  return <OnChangePlugin ignoreSelectionChange onChange={(state: EditorState, _editor, tags) => {
    if (tags.has(SYNC_DRAFT)) return;
    const draft = state.read(readDraft);
    latest.current.onChange(draft.text, draft.images, draft.tag);
  }} />;
}

const SHELL_PREFIX_STYLE = 'color: var(--composer-shell-prefix); padding-inline-end: var(--composer-shell-gap)';

function ShellPrefix() {
  const [editor] = useLexicalComposerContext();
  useEffect(() => editor.registerNodeTransform(RootNode, () => {
    if (editor.isComposing()) return;
    const text = readDraft().text;
    const nodes = $getRoot().getAllTextNodes();
    const first = text.trimStart().startsWith('!') && nodes.find(item => item.getTextContent().trimStart());
    for (const node of nodes) {
      if (node !== first && node.getStyle() === SHELL_PREFIX_STYLE) node.setStyle('');
    }
    if (!first || (first.getTextContent() === '!' && first.getStyle() === SHELL_PREFIX_STYLE)) return;
    if (first.getStyle() === SHELL_PREFIX_STYLE) first.setStyle('');
    const index = first.getTextContent().search(/\S/);
    const parts = first.splitText(index, index + 1);
    parts[index === 0 ? 0 : 1].setStyle(SHELL_PREFIX_STYLE);
  }), [editor]);
  return null;
}

export function ComposerEditor(props: Props) {
  return <AttachmentLocked value={props.readOnly || props.busy}><TagScope value={{ workspaceId: props.workspaceId ?? '', availability: props.tagAvailability ?? 'checking' }}><LexicalComposer initialConfig={{
    namespace: 'LucidityComposer', nodes: [ImageNode, MessageTagNode], editable: !props.readOnly,
    onError: error => props.onError(error.message),
    editorState: () => replaceDraft(props.value, props.images, props.tag),
  }}>
    <div className="composer-editor-wrap" data-shell-gap={/^\s*!(?!\s)/.test(props.value) || undefined}>
      <PlainTextPlugin contentEditable={<ContentEditable className="composer-editor"
        aria-label={props.value.trimStart().startsWith('!') ? 'Shell command' : 'Message the agent'}
        aria-placeholder={props.placeholder} aria-readonly={props.readOnly} data-draft={props.value}
        placeholder={<span className="composer-placeholder">{props.placeholder}</span>} />}
        ErrorBoundary={LexicalErrorBoundary} />
      <HistoryPlugin />
      <ShellPrefix />
      <FileMentions workspaceId={props.workspaceId} available={!!props.filesAvailable && !props.readOnly && !props.value.trimStart().startsWith('!')} />
      <Sync {...props} />
    </div>
  </LexicalComposer></TagScope></AttachmentLocked>;
}
