import { memo, useMemo, type ReactNode } from 'react';
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MarkdownCodeBlock } from './CodeBlock';
import { api, errorText } from './api';
import { useStreamingText } from './useStreamingText';
import { resolveMessageLink } from '../src/messageLinks';

const plugins = [remarkGfm];

function MarkdownTable({ children }: { children?: ReactNode }) {
  return <div className="markdown-table" role="region" aria-label="Table" tabIndex={0}>
    <table>{children}</table>
  </div>;
}

// Draft edits and unrelated workspace snapshots must not reparse chat history.
// Primitive text props also survive the fresh objects received over IPC.
export const MessageMarkdown = memo(function MessageMarkdown({ text, live = false, workspacePath, onOpenFile, onError }: {
  text: string;
  live?: boolean;
  workspacePath: string;
  onOpenFile: (path: string, line?: number, column?: number) => void;
  onError: (message: string) => void;
}) {
  const visible = useStreamingText(text, live);
  const components = useMemo<Components>(() => ({
    pre: MarkdownCodeBlock,
    table: MarkdownTable,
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
  }), [onError, onOpenFile, workspacePath]);
  // A new transport chunk can arrive before the reveal advances. Preserve the
  // parsed tree until visible text changes instead of parsing the old text twice.
  return useMemo(() => <Markdown remarkPlugins={plugins} components={components}
    urlTransform={url => /^(?:file:|[a-z]:[\\/])/i.test(url) ? url : defaultUrlTransform(url)}>{visible}</Markdown>, [visible, components]);
});
