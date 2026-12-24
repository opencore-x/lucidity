import { memo, useLayoutEffect, useMemo, type ReactNode } from 'react';
import Markdown, { defaultUrlTransform, type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MarkdownCodeBlock } from './CodeBlock';
import { api, errorText } from './api';
import { rendererCodeTrace } from './codeTurnTrace';
import { useStreamingText } from './useStreamingText';
import { resolveMessageLink } from '../src/messageLinks';
import { codePromptDisplay } from '../src/codePromptDisplay';
import { githubRepository } from '@lucidity/shared';
import { remarkCodeReferences, TASK_REFERENCE_CLASS, taskReferenceProps } from '../src/taskReferences';
import { PERSON_MENTION_CLASS, remarkPersonMentions, type MentionPerson } from '../src/personMentions';
import { PersonMention } from './PersonMention';
import './taskReferences.css';


function MarkdownTable({ children }: { children?: ReactNode }) {
  return <div className="markdown-table" role="region" aria-label="Table" tabIndex={0}>
    <table>{children}</table>
  </div>;
}

// Draft edits and unrelated workspace snapshots must not reparse chat history.
// Primitive text props also survive the fresh objects received over IPC, which is why
// the turn's people arrive as JSON.
export const MessageMarkdown = memo(function MessageMarkdown({ text, live = false, humanPrompt = false, people: peopleJson, traceRequestId, workspacePath, repoHtmlUrl, onOpenFile, onOpenTask, onError }: {
  text: string;
  people?: string;
  live?: boolean;
  humanPrompt?: boolean;
  traceRequestId?: string;
  workspacePath: string;
  /** The conversation repository's trusted GitHub page. Issue references link only with it. */
  repoHtmlUrl?: string;
  onOpenFile: (path: string, line?: number, column?: number) => void;
  /** Opens a task identifier. Without it identifiers keep their styling and stay plain text. */
  onOpenTask?: (identifier: string) => void;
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
  const repository = useMemo(() => githubRepository(repoHtmlUrl), [repoHtmlUrl]);
  const remarkPlugins = useMemo(() => {
    const list: NonNullable<Options['remarkPlugins']> = [remarkGfm, [remarkCodeReferences, { repository }]];
    if (people.length) list.push([remarkPersonMentions, { people }]);
    return list;
  }, [people, repository]);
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
      if (person) return <PersonMention person={person}>{children}</PersonMention>;
      const identifier = node?.properties?.dataTaskIdentifier;
      if (className !== TASK_REFERENCE_CLASS || !onOpenTask || typeof identifier !== 'string')
        return <span className={className} {...props}>{children}</span>;
      return <span className={className} {...props} {...taskReferenceProps(identifier, onOpenTask)}>{children}</span>;
    },
  }), [onError, onOpenFile, onOpenTask, people, prompt, workspacePath]);
  // A new transport chunk can arrive before the reveal advances. Preserve the
  // parsed tree until visible text changes instead of parsing the old text twice.
  return useMemo(() => <Markdown remarkPlugins={remarkPlugins} components={components}
    urlTransform={url => /^(?:file:|[a-z]:[\\/])/i.test(url) ? url : defaultUrlTransform(url)}>{prompt?.text ?? visible}</Markdown>, [prompt, visible, components, remarkPlugins]);
});
