import {
  Children,
  isValidElement,
  memo,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { monaco, languageFor } from './monaco';
import { codeThemes } from './codeThemes';
import { useCodeTheme } from './CodeTheme';

export const CodeBlock = memo(function CodeBlock({
  text,
  language = '',
}: {
  text: string;
  language?: string;
}) {
  const { theme } = useCodeTheme();
  const [highlight, setHighlight] = useState<{
    text: string;
    language: string;
    theme: string;
    html: string;
  }>();
  useEffect(() => {
    let stale = false;
    // Large or unlabelled blocks remain readable without tokenizing streaming output.
    if (!language || text.length > 20_000) return;
    const id =
      monaco.languages
        .getLanguages()
        .find(
          (item) =>
            item.id === language ||
            item.aliases?.some(
              (alias) => alias.toLowerCase() === language.toLowerCase(),
            ),
        )?.id || languageFor(`snippet.${language}`);
    void monaco.editor
      .colorize(text, id, { tabSize: 2 })
      .then((html) => {
        // Monaco escapes source text and adds a final line break for its renderer.
        if (!stale)
          setHighlight({
            text,
            language,
            theme,
            html: html.replace(/<br\/>$/, ''),
          });
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [text, language, theme]);
  const colors = codeThemes[theme].colors;
  const html =
    highlight?.text === text &&
    highlight.language === language &&
    highlight.theme === theme
      ? highlight.html
      : undefined;
  return (
    <pre
      className="themed-code"
      style={{
        background: colors['editor.background'],
        color: colors['editor.foreground'],
      }}
    >
      {html === undefined ? (
        <code>{text}</code>
      ) : (
        <code dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </pre>
  );
});

export function MarkdownCodeBlock({ children }: { children?: ReactNode }) {
  const child = Children.toArray(children)[0];
  if (
    !isValidElement<{ children?: ReactNode; className?: string }>(child) ||
    typeof child.props.children !== 'string'
  )
    return <pre>{children}</pre>;
  return (
    <CodeBlock
      text={child.props.children}
      language={/language-([^\s]+)/.exec(child.props.className || '')?.[1]}
    />
  );
}
