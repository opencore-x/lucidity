import * as React from 'react';
import Constants from 'expo-constants';
import { recallMarkdown } from '@/lib/recallSources';
import { CodeReferenceContext, linkTokenReferences } from '@/lib/codeReferences';
import MarkdownIt, { type MarkdownItToken } from 'markdown-it';
import { VStack, HStack, Text, Divider, ScrollView } from '@expo/ui/swift-ui';
import { markdownTableRows, TABLE_COLUMN_WIDTH, type TableAlignment } from './markdownTable';
import { CodeSelectableText, CodeSelectionContext } from './CodeSelectableText';
import {
  font,
  foregroundStyle,
  background,
  cornerRadius,
  padding,
  frame,
  fixedSize,
  multilineTextAlignment,
} from '@/lib/ui/modifiers';

/**
 * Renders markdown as native `@expo/ui` SwiftUI views, so it composes inside the task
 * sheet's `Host` tree (no webview, no RN renderer). Block structure is parsed in JS with
 * `markdown-it`; every inline span is delegated to SwiftUI's native `Text markdownEnabled`
 * (bold/italic/inline-code/links/strike). Covered blocks: headings, paragraphs, fenced /
 * indented code (monospaced card), tables, bullet/ordered lists, blockquotes, and rules.
 *
 * Color syntax highlighting inside code blocks is a planned fast-follow — for now code
 * renders single-color and monospaced.
 */

const md = new MarkdownIt({ linkify: true, breaks: false });

type Theme = {
  text: string;
  muted: string;
  codeBg: string;
};

function themeFor(dark: boolean): Theme {
  return {
    text: dark ? '#E5E5E7' : '#1C1C1E',
    muted: '#8E8E93',
    // Code / quote cards sit on the inset-grouped section card (≈#1C1C1E dark, white light),
    // so the fill needs enough contrast to read as a raised card: a clearly-lighter gray in
    // dark mode, a slightly-deeper gray in light mode.
    codeBg: dark ? '#3A3A3C' : '#E5E5EA',
  };
}

const HEADING_SIZE: Record<number, number> = { 1: 24, 2: 20, 3: 18, 4: 16, 5: 15, 6: 14 };

// The matching close index for a container `*_open` token: walk forward tracking nesting
// depth (handles nested same-type containers like a list inside a list).
function findClose(tokens: MarkdownItToken[], openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    if (tokens[i].nesting === 1) depth++;
    else if (tokens[i].nesting === -1) depth--;
    if (depth === 0) return i;
  }
  return tokens.length - 1;
}

const fullWidth = frame({ maxWidth: Infinity, alignment: 'leading' });

function normalizeSoftBreaks(content: string, breaks?: boolean) {
  // SwiftUI's Markdown renderer drops a soft break. Collapse it to a space
  // for prose and preserve it as a hard break for narration logs.
  return content.replace(/([^\s\\])[ \t]*\n[ \t]*/g, breaks ? '$1  \n' : '$1 ');
}

function InlineText({
  content,
  theme,
  size,
  weight,
  breaks,
  alignment,
}: {
  content: string;
  theme: Theme;
  size: number;
  weight?: 'regular' | 'semibold';
  breaks?: boolean;
  alignment?: TableAlignment;
}) {
  const text = normalizeSoftBreaks(content, breaks);
  const selection = React.useContext(CodeSelectionContext);
  if (selection && text) return <CodeSelectableText text={text} color={theme.text} fontSize={size}
    markdown bold={weight === 'semibold'} alignment={alignment} />;
  const nativeAlignment = alignment === 'right' ? 'trailing' : alignment === 'center' ? 'center' : 'leading';
  return (
    <Text markdownEnabled modifiers={[
      foregroundStyle(theme.text), font({ size, weight }),
      ...(alignment ? [
        multilineTextAlignment(nativeAlignment),
        fixedSize({ horizontal: false, vertical: true }),
      ] : []), alignment ? frame({ maxWidth: Infinity, alignment: nativeAlignment }) : fullWidth,
    ]}>
      {text}
    </Text>
  );
}

function CodeBlock({ code, theme }: { code: string; theme: Theme }) {
  const selection = React.useContext(CodeSelectionContext);
  return (
    <VStack
      alignment="leading"
      modifiers={[fullWidth, padding({ horizontal: 12, vertical: 10 }), background(theme.codeBg), cornerRadius(8)]}>
      {selection ? <CodeSelectableText text={code} color={theme.text} fontSize={13} monospaced /> :
      <Text modifiers={[font({ design: 'monospaced', size: 13 }), foregroundStyle(theme.text), fullWidth]}>
        {code}
      </Text>}
    </VStack>
  );
}

function ListBlock({
  ordered,
  tokens,
  theme,
  keyBase,
  breaks,
}: {
  ordered: boolean;
  tokens: MarkdownItToken[];
  theme: Theme;
  keyBase: string;
  breaks?: boolean;
}) {
  const groupParagraphs = React.useContext(CodeSelectionContext) !== null;
  const items: React.ReactNode[] = [];
  let i = 0;
  let n = 1;
  while (i < tokens.length) {
    if (tokens[i].type === 'list_item_open') {
      const close = findClose(tokens, i);
      const inner = tokens.slice(i + 1, close);
      const marker = ordered ? `${n}.` : '•';
      items.push(
        <HStack key={`${keyBase}-li-${i}`} spacing={8} alignment="top">
          <Text modifiers={[foregroundStyle(theme.muted), font({ size: 16 })]}>{marker}</Text>
          <VStack spacing={4} alignment="leading" modifiers={[fullWidth]}>
            {renderBlocks(inner, theme, `${keyBase}-li-${i}`, breaks, groupParagraphs)}
          </VStack>
        </HStack>
      );
      n++;
      i = close + 1;
    } else {
      i++;
    }
  }
  return (
    <VStack spacing={6} alignment="leading" modifiers={[fullWidth]}>
      {items}
    </VStack>
  );
}

function Blockquote({ children, theme }: { children: React.ReactNode; theme: Theme }) {
  return (
    <VStack
      alignment="leading"
      spacing={6}
      modifiers={[fullWidth, padding({ horizontal: 12, vertical: 8 }), background(theme.codeBg), cornerRadius(6)]}>
      {children}
    </VStack>
  );
}

function TableBlock({ tokens, theme, breaks }: {
  tokens: MarkdownItToken[]; theme: Theme; breaks?: boolean;
}) {
  const rows = markdownTableRows(tokens);
  return (
    <ScrollView axes="horizontal" modifiers={[fullWidth, fixedSize({ horizontal: false, vertical: true })]}>
      <VStack spacing={0} alignment="leading" modifiers={[cornerRadius(8)]}>
        {rows.map((row, index) => (
          <React.Fragment key={index}>
            <HStack spacing={0} alignment="top" modifiers={row.header ? [background(theme.codeBg)] : []}>
              {row.cells.map((cell, column) => (
                <VStack key={column} modifiers={[padding({ horizontal: 12, vertical: 10 }), frame({ width: TABLE_COLUMN_WIDTH })]}>
                  <InlineText content={cell.inline?.content ?? ''} theme={theme} size={16}
                    weight={row.header ? 'semibold' : 'regular'} alignment={cell.alignment} breaks={breaks} />
                </VStack>
              ))}
            </HStack>
            {index < rows.length - 1 ? <Divider /> : null}
          </React.Fragment>
        ))}
      </VStack>
    </ScrollView>
  );
}

function renderBlocks(
  tokens: MarkdownItToken[],
  theme: Theme,
  keyBase: string,
  breaks?: boolean,
  groupParagraphs = false,
): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    const key = `${keyBase}-${i}`;
    switch (tok.type) {
      case 'table_open': {
        const close = findClose(tokens, i);
        out.push(<TableBlock key={key} tokens={tokens.slice(i + 1, close)} theme={theme} breaks={breaks} />);
        i = close + 1;
        break;
      }
      case 'heading_open': {
        const level = Number(tok.tag.slice(1)) || 1;
        const inline = tokens[i + 1];
        out.push(
          <InlineText
            key={key}
            content={inline?.content ?? ''}
            theme={theme}
            size={HEADING_SIZE[level] ?? 16}
            weight="semibold"
            breaks={breaks}
          />
        );
        i = findClose(tokens, i) + 1;
        break;
      }
      case 'paragraph_open': {
        if (groupParagraphs) {
          const paragraphs: string[] = [];
          do {
            paragraphs.push(normalizeSoftBreaks(tokens[i + 1]?.content ?? '', breaks));
            i = findClose(tokens, i) + 1;
          } while (tokens[i]?.type === 'paragraph_open');
          out.push(<CodeSelectableText key={key} text={paragraphs.join('\n\n')} color={theme.text} markdown />);
          break;
        }
        const inline = tokens[i + 1];
        out.push(
          <InlineText key={key} content={inline?.content ?? ''} theme={theme} size={16} breaks={breaks} />
        );
        i = findClose(tokens, i) + 1;
        break;
      }
      case 'fence':
      case 'code_block': {
        out.push(<CodeBlock key={key} code={tok.content.replace(/\n+$/, '')} theme={theme} />);
        i++;
        break;
      }
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const close = findClose(tokens, i);
        out.push(
          <ListBlock
            key={key}
            ordered={tok.type === 'ordered_list_open'}
            tokens={tokens.slice(i + 1, close)}
            theme={theme}
            keyBase={key}
            breaks={breaks}
          />
        );
        i = close + 1;
        break;
      }
      case 'blockquote_open': {
        const close = findClose(tokens, i);
        out.push(
          <Blockquote key={key} theme={theme}>
            {renderBlocks(tokens.slice(i + 1, close), theme, key, breaks, groupParagraphs)}
          </Blockquote>
        );
        i = close + 1;
        break;
      }
      case 'hr': {
        out.push(<Divider key={key} />);
        i++;
        break;
      }
      default:
        i++;
    }
  }
  return out;
}

/** A top-level markdown block plus a source-derived key. The key is stable for every settled
 *  block and changes only for the growing tail, which is what lets a streaming re-parse reuse
 *  the native subtrees of everything above the tail (see {@link MarkdownView}). */
type Block = { key: string; tokens: MarkdownItToken[] };

function splitTopLevel(tokens: MarkdownItToken[], lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  let n = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    const end = tok.nesting === 1 ? findClose(tokens, i) + 1 : i + 1;
    // Signature = the block's own source lines (markdown-it's `map` is [start, end) line indices).
    const sig = tok.map ? lines.slice(tok.map[0], tok.map[1]).join('\n') : `${tok.type}:${tok.content}`;
    blocks.push({ key: `${n}:${tok.type}:${sig}`, tokens: tokens.slice(i, end) });
    i = end;
    n++;
  }
  return blocks;
}

export function MarkdownView({
  content,
  dark,
  breaks,
}: {
  content: string;
  dark: boolean;
  /** Preserve the source's line structure — every soft line break renders as a real newline instead
   *  of being collapsed into flowing prose. For narration/working logs, where the model's own
   *  line-by-line layout is the content, not incidental wrapping. */
  breaks?: boolean;
}) {
  const theme = React.useMemo(() => themeFor(dark), [dark]);
  const groupParagraphs = React.useContext(CodeSelectionContext) !== null;
  // Re-parsing the whole (growing) message on every streamed flush is cheap in JS, but rebuilding
  // every block's native SwiftUI subtree each time is not — late in a long reply it blows the frame
  // budget and text lands in clumps. So cache each rendered block by its source-derived key and
  // reuse the element for any block whose source is unchanged; React sees the same ref and skips it,
  // leaving only the streaming tail block to re-render.
  const cacheRef = React.useRef<Map<string, React.ReactNode>>(new Map());
  const themeRef = React.useRef(theme);
  if (themeRef.current !== theme) {
    themeRef.current = theme;
    cacheRef.current.clear(); // colors are baked into the cached nodes
  }
  // Code transcripts link task and issue references. The repository is part of each block's output.
  const references = React.useContext(CodeReferenceContext);
  const referencesRef = React.useRef(references);
  if (referencesRef.current !== references) {
    referencesRef.current = references;
    cacheRef.current.clear();
  }

  const blocks = React.useMemo(() => {
    const cache = cacheRef.current;
    const rendered = recallMarkdown(content, Constants.expoConfig?.scheme);
    const tokens = md.parse(rendered, {});
    if (references) linkTokenReferences(tokens, { repository: references.repository, tasks: true },
      inline => md.parseInline(inline, {}));
    if (groupParagraphs) {
      // A UIKit selection belongs to one text view. Keep consecutive prose
      // together so the selection can cross the boundary between paragraphs.
      return renderBlocks(tokens, theme, 'markdown', breaks, true);
    }
    const parsed = splitTopLevel(tokens, rendered.split('\n'));
    const live = new Set<string>();
    const out: React.ReactNode[] = [];
    for (const b of parsed) {
      live.add(b.key);
      let node = cache.get(b.key);
      if (node === undefined) {
        node = (
          <React.Fragment key={b.key}>{renderBlocks(b.tokens, theme, b.key, breaks)}</React.Fragment>
        );
        cache.set(b.key, node);
      }
      out.push(node);
    }
    for (const k of cache.keys()) if (!live.has(k)) cache.delete(k); // drop superseded tail states
    return out;
  }, [content, theme, breaks, groupParagraphs, references]);

  return (
    <VStack spacing={10} alignment="leading" modifiers={[fullWidth]}>
      {blocks}
    </VStack>
  );
}
