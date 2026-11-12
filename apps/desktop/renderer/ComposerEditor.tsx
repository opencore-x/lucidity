import { createContext, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, type ReactNode, type Ref } from 'react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import {
  $createParagraphNode, $createTextNode, $getRoot, $getNodeByKey,
  $isElementNode, $insertNodes, DecoratorNode,
  CLEAR_HISTORY_COMMAND, COMMAND_PRIORITY_HIGH, HISTORY_PUSH_TAG, KEY_ENTER_COMMAND,
  type EditorState, type LexicalNode, type NodeKey, type SerializedLexicalNode,
} from 'lexical';
import { FileImage, FileText, X } from 'lucide-react';
import { isComposerDocument, type ComposerAttachment } from './composerFiles';
import { ImageHoverPreview } from './ImageHoverPreview';
import { FileMentions } from './FileMentions';

export interface ComposerEditorHandle { focus(): void }
type ImageWithPosition = ComposerAttachment & { offset?: number };
type ImageJSON = SerializedLexicalNode & { image: ImageWithPosition };
const AttachmentLocked = createContext(false);
const SYNC_DRAFT = 'sync-composer-draft';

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
  const Icon = document ? FileText : FileImage;
  const chip = <span className="composer-image" data-attachment-kind={document ? 'file' : 'image'}>
    <Icon size={15} className="composer-image-icon" aria-hidden="true" />
    <span>{image.name}</span>
    <button type="button" className="icon-button" disabled={locked} aria-label={`Remove ${image.name}`} onClick={() => {
      if (!editor.isEditable()) return;
      editor.update(() => { $getNodeByKey(nodeKey)?.remove(); }, { tag: HISTORY_PUSH_TAG });
      editor.focus();
    }}><X size={12} /></button>
  </span>;
  return document ? chip : <ImageHoverPreview src={`data:${image.mediaType};base64,${image.dataBase64}`}>{chip}</ImageHoverPreview>;
}

function imageNodes(): ImageNode[] {
  const result: ImageNode[] = [];
  const visit = (node: LexicalNode) => {
    if (node instanceof ImageNode) result.push(node);
    else if ($isElementNode(node)) node.getChildren().forEach(visit);
  };
  visit($getRoot());
  return result;
}

function readDraft() {
  let text = '';
  const images: ImageWithPosition[] = [];
  const visit = (node: LexicalNode) => {
    if (node instanceof ImageNode) images.push({ ...node.__image, offset: text.length });
    else if ($isElementNode(node)) node.getChildren().forEach(visit);
    else text += node.getTextContent();
  };
  $getRoot().getChildren().forEach((node, index) => { if (index) text += '\n\n'; visit(node); });
  return { text, images };
}

function replaceDraft(text: string, images: ImageWithPosition[]) {
  const paragraph = $createParagraphNode();
  let offset = 0;
  for (const image of images) {
    const next = Math.max(offset, Math.min(text.length, image.offset ?? text.length));
    if (next > offset) paragraph.append($createTextNode(text.slice(offset, next)));
    paragraph.append(new ImageNode(image));
    offset = next;
  }
  if (offset < text.length) paragraph.append($createTextNode(text.slice(offset)));
  $getRoot().clear().append(paragraph);
}

interface Props {
  workspaceId?: string;
  filesAvailable?: boolean;
  ref?: Ref<ComposerEditorHandle>;
  value: string;
  images: ImageWithPosition[];
  placeholder: string;
  readOnly: boolean;
  busy: boolean;
  onChange: (text: string, images: ImageWithPosition[]) => void;
  onSend: (steer: boolean) => void;
  onError: (message: string) => void;
}

function Sync({ ref, value, images, readOnly, onChange, onSend }: Props) {
  const [editor] = useLexicalComposerContext();
  const latest = useRef({ onChange, onSend }); latest.current = { onChange, onSend };
  useImperativeHandle(ref, () => ({ focus: () => editor.focus() }), [editor]);
  useEffect(() => { editor.setEditable(!readOnly); }, [editor, readOnly]);
  useEffect(() => editor.registerCommand(KEY_ENTER_COMMAND, event => {
    if (event?.target instanceof HTMLElement && event.target.closest('button')) return true;
    if (!event || event.shiftKey || event.isComposing || editor.isComposing()) return false;
    event.preventDefault();
    latest.current.onSend(event.metaKey || event.ctrlKey);
    return true;
  }, COMMAND_PRIORITY_HIGH), [editor]);
  useLayoutEffect(() => {
    const current = editor.getEditorState().read(readDraft);
    if (current.text === value && current.images.length === images.length && current.images.every((image, index) => image.id === images[index].id)) return;
    const replace = current.text !== value;
    const removed = current.images.some(image => !images.some(next => next.id === image.id));
    editor.update(() => {
      if (replace) {
        replaceDraft(value, images);
        if (editor.getRootElement()?.contains(document.activeElement)) $getRoot().selectEnd();
      } else {
        const existing = imageNodes();
        existing.filter(node => !images.some(image => image.id === node.__image.id)).forEach(node => node.remove());
        const added = images.filter(image => !existing.some(node => node.__image.id === image.id));
        if (added.length) {
          $getRoot().selectStart();
          $insertNodes(added.flatMap(image => [new ImageNode(image), $createTextNode(' ')]));
        }
      }
    }, { tag: replace || removed ? SYNC_DRAFT : HISTORY_PUSH_TAG, discrete: true });
    if (replace || removed) editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
  }, [editor, value, images]);
  return <OnChangePlugin ignoreSelectionChange onChange={(state: EditorState, _editor, tags) => {
    if (tags.has(SYNC_DRAFT)) return;
    const draft = state.read(readDraft);
    latest.current.onChange(draft.text, draft.images);
  }} />;
}

export function ComposerEditor(props: Props) {
  return <AttachmentLocked value={props.readOnly || props.busy}><LexicalComposer initialConfig={{
    namespace: 'LucidityComposer', nodes: [ImageNode], editable: !props.readOnly,
    onError: error => props.onError(error.message),
    editorState: () => replaceDraft(props.value, props.images),
  }}>
    <div className="composer-editor-wrap">
      <PlainTextPlugin contentEditable={<ContentEditable className="composer-editor" aria-label="Message the agent"
        aria-placeholder={props.placeholder} aria-readonly={props.readOnly} data-draft={props.value}
        placeholder={<span className="composer-placeholder">{props.placeholder}</span>} />}
        ErrorBoundary={LexicalErrorBoundary} />
      <HistoryPlugin />
      <FileMentions workspaceId={props.workspaceId} available={!!props.filesAvailable && !props.readOnly} />
      <Sync {...props} />
    </div>
  </LexicalComposer></AttachmentLocked>;
}
