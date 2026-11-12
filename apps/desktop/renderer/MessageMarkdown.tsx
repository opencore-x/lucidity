import { memo, useMemo, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MarkdownCodeBlock } from './CodeBlock';
import { api, errorText } from './api';
import { useStreamingText } from './useStreamingText';

const plugins = [remarkGfm];

function MarkdownTable({ children }: { children?: ReactNode }) {
  return <div className="markdown-table" role="region" aria-label="Table" tabIndex={0}>
    <table>{children}</table>
  </div>;
}

// Draft edits and unrelated workspace snapshots must not reparse chat history.
// Primitive text props also survive the fresh objects received over IPC.
export const MessageMarkdown = memo(function MessageMarkdown({ text, live = false, onError }: {
  text: string;
  live?: boolean;
  onError: (message: string) => void;
}) {
  const visible = useStreamingText(text, live);
  const components = useMemo<Components>(() => ({
    pre: MarkdownCodeBlock,
    table: MarkdownTable,
    a: ({ href, children }) => <a href={href} onClick={event => {
      event.preventDefault();
      if (href) void api.request('openExternal', { url: href }).catch(cause => onError(errorText(cause)));
    }}>{children}</a>,
    img: () => null,
  }), [onError]);
  return <Markdown remarkPlugins={plugins} components={components}>{visible}</Markdown>;
});
