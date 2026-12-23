import { memo, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import Markdown, { defaultUrlTransform, type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MarkdownCodeBlock } from './CodeBlock';
import { api, errorText } from './api';
import { rendererCodeTrace } from './codeTurnTrace';
import { useStreamingText } from './useStreamingText';
import { resolveMessageLink } from '../src/messageLinks';
import { codePromptDisplay } from '../src/codePromptDisplay';
import { remarkTaskReferences } from '../src/taskReferences';
import { PERSON_MENTION_CLASS, remarkPersonMentions, type MentionPerson, type PersonMentionReport } from '../src/personMentions';
import { publishRenderedMentions } from './renderedMentions';
import { PersonMention } from './PersonMention';
import './taskReferences.css';

const plugins = [remarkGfm, remarkTaskReferences];

function MarkdownTable({ children }: { children?: ReactNode }) {
  return <div className="markdown-table" role="region" aria-label="Table" tabIndex={0}>
    <table>{children}</table>
  </div>;
}

// Draft edits and unrelated workspace snapshots must not reparse chat history.
// Primitive text props also survive the fresh objects received over IPC, which is why
// the turn's people arrive as JSON.
export const MessageMarkdown = memo(function MessageMarkdown({ text, live = false, humanPrompt = false, people: peopleJson, mentionKey, traceRequestId, workspacePath, onOpenFile, onError }: {
  text: string;
  people?: string;
  /** Publishes which people this body rendered, for the message header. */
  mentionKey?: string;
  live?: boolean;
  humanPrompt?: boolean;
  traceRequestId?: string;
  workspacePath: string;
  onOpenFile: (path: string, line?: number, column?: number) => void;
  onError: (message: string) => void;
}) {
  const visible = useStreamingText(text, live);
  const hasText = !!traceRequestId && !!visible.trim();
  useLayoutEffect(() => {
    if (!traceRequestId || !hasText || document.visibilityState !== 'visible') return;
    rendererCodeTrace.first(traceRequestId, 'transcript_committed');
    if (rendererCodeTrace.count(traceRequestId, 'transcript_frame')) return;
    // Leave one rendering opportunity after the React commit. Chromium does not expose
    // when an arbitrary streamed message's pixels actually reach the display.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (document.visibilityState === 'visible') rendererCodeTrace.first(traceRequestId, 'transcript_frame');
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [traceRequestId, hasText]);
  const prompt = useMemo(() => humanPrompt ? codePromptDisplay(visible) : undefined, [humanPrompt, visible]);
  const people = useMemo(() => peopleJson ? JSON.parse(peopleJson) as MentionPerson[] : [], [peopleJson]);
  const report = useRef<PersonMentionReport>({ first: [] }).current;
  const remarkPlugins = useMemo<Options['remarkPlugins']>(() => people.length ? [...plugins, [remarkPersonMentions, { people, report }]] : plugins, [people, report]);
  const components = useMemo<Components>(() => ({
    pre: MarkdownCodeBlock,
    table: MarkdownTable,
    p: prompt ? ({ node, children }) => <p>
      {/* Preserve the original whitespace in text selections without indenting the paragraph. */}
      {node?.position?.start.offset === prompt.offset && <span aria-hidden="true" style={{ fontSize: 0, whiteSpace: 'pre' }}>{prompt.indent}</span>}
      {children}
    </p> : 'p',
    a: ({ href, children }) => <a href={href} onClick={event => {
      if (href?.startsWith('#')) return;
      event.preventDefault();
      if (!href) return;
      try {
        const link = resolveMessageLink(href, workspacePath);
        if (link.kind === 'file') onOpenFile(link.path, link.line, link.column);
        else void api.request('openExternal', { url: link.url }).catch(cause => onError(errorText(cause)));
      } catch (cause) { onError(errorText(cause)); }
    }}>{children}</a>,
    img: () => null,
    span: ({ node, className, children, ...props }) => {
      const id = node?.properties?.dataPersonId;
      const person = className === PERSON_MENTION_CLASS && node?.properties?.dataFirst === 'true' ? people.find(item => item.id === id) : undefined;
      return person ? <PersonMention person={person}>{children}</PersonMention> : <span className={className} {...props}>{children}</span>;
    },
  }), [onError, onOpenFile, people, prompt, workspacePath]);
  // A new transport chunk can arrive before the reveal advances. Preserve the
  // parsed tree until visible text changes instead of parsing the old text twice.
  const markdown = useMemo(() => <Markdown remarkPlugins={remarkPlugins} components={components}
    urlTransform={url => /^(?:file:|[a-z]:[\\/])/i.test(url) ? url : defaultUrlTransform(url)}>{prompt?.text ?? visible}</Markdown>, [prompt, visible, components, remarkPlugins]);
  // The plugin fills the report while Markdown renders; publish it before paint so the header
  // never shows a photo the body is also showing.
  useLayoutEffect(() => { if (mentionKey) publishRenderedMentions(mentionKey, [...report.first]); }, [mentionKey, markdown, report]);
  useLayoutEffect(() => mentionKey ? () => publishRenderedMentions(mentionKey) : undefined, [mentionKey]);
  return markdown;
});
