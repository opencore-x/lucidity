import { CodeTaskLinkContext } from '@/lib/codeTaskLinks';
import * as React from 'react';
import Constants from 'expo-constants';
import { recallMarkdown } from '@/lib/recallSources';
import { CodeReferenceContext, linkTokenReferences } from '@/lib/codeReferences';
import { Linking, ScrollView, StyleSheet, Text, View, type TextStyle } from 'react-native';
import { markdownTableRows, TABLE_COLUMN_WIDTH, type TableAlignment } from './markdownTable';
import MarkdownIt, { type MarkdownItToken } from 'markdown-it';
import { COLORS } from '@/lib/theme';
import { ANDROID_ACCENT } from '@/lib/androidTheme';

/**
 * Android twin of `MarkdownView`.
 *
 * The iOS file exists because `@expo/ui`'s `Text` only understands INLINE markdown, so it
 * splits the block structure itself with `markdown-it` and hands each block's inline span to
 * SwiftUI. Android has no equivalent of that inline renderer at all, so this twin walks one
 * level deeper: the same block split, and then the inline children markdown-it already parsed
 * are turned into nested React Native `Text` runs here.
 *
 * That is why there is no markdown library added. `markdown-it` is the same parser the iOS
 * file runs; SwiftUI's share of the work is the only part being reimplemented. The block set
 * is deliberately identical: headings, paragraphs, fenced / indented code, bullet and ordered
 * lists, tables, blockquotes, and rules. Inline: bold, italic, inline code, links, strikethrough.
 *
 * Colour syntax highlighting inside code blocks is the same planned fast-follow it is on iOS.
 */

const md = new MarkdownIt({ linkify: true, breaks: false });

type Theme = {
  text: string;
  muted: string;
  codeBg: string;
  rule: string;
  link: string;
  fontFamily?: string;
  bodySize?: number;
};

function themeFor(dark: boolean): Theme {
  const scheme = dark ? 'dark' : 'light';
  return {
    text: COLORS[scheme].foreground,
    muted: COLORS[scheme].mutedForeground,
    // Code and quote cards sit on the Material tonal card a grouped `Section` draws, so the
    // fill has to be a step off THAT rather than off the page. These are Material's
    // `surfaceContainerHigh` (dark) and `surfaceContainerHighest` (light) for a neutral seed,
    // the same ladder `shims/swift-ui/tokens.ts` paints the card itself from. Read on the bare
    // page background too, which is where chat renders them.
    codeBg: dark ? '#2B2930' : '#E6E0E9',
    rule: dark ? '#38343E' : '#E3DEE7',
    // No hue: the app is seeded from black. An underline is the link affordance here, so the
    // colour only has to be the ordinary label colour at full strength.
    link: dark ? ANDROID_ACCENT.dark : ANDROID_ACCENT.light,
  };
}

const HEADING_SIZE: Record<number, number> = { 1: 24, 2: 20, 3: 18, 4: 16, 5: 15, 6: 14 };

/** Prose wants a line box taller than the glyphs. RN's `lineHeight` is the whole box, not the
 *  gap added between lines, so it has to include the font size. */
const leading = (size: number) => Math.round(size * 1.4);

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

function hrefOf(tok: MarkdownItToken): string | null {
  for (const [name, value] of tok.attrs ?? []) if (name === 'href') return value;
  return null;
}

function MarkdownLink({ href, children, style }: { href: string; children: string; style: TextStyle }) {
  const openTask = React.useContext(CodeTaskLinkContext);
  return <Text style={style} onPress={() => {
    // A transcript task reference is a relative `/task/...` link with nothing for the system to open.
    if (!openTask?.(href) && /^[a-z][a-z0-9+.-]*:/i.test(href)) void Linking.openURL(href);
  }}>{children}</Text>;
}

const STRONG: TextStyle = { fontWeight: '700' };
const EM: TextStyle = { fontStyle: 'italic' };
const STRIKE: TextStyle = { textDecorationLine: 'line-through' };

/**
 * markdown-it's inline children as React Native text runs.
 *
 * The children arrive flat with `nesting` +1/-1 around each span, so a style stack turns them
 * back into a set of merged styles and every `text` token is emitted with whatever is open at
 * that point. Sibling `Text` elements inside a parent `Text` flow inline, so a flat emission
 * renders the same as a nested one and needs no recursion.
 *
 * A link run gets its `onPress` per segment rather than once around the whole span. Same
 * result to touch, and it avoids having to reassemble the run.
 */
function inlineRuns(
  children: MarkdownItToken[] | null,
  theme: Theme,
  keyBase: string,
  breaks: boolean | undefined
): React.ReactNode[] {
  if (!children) return [];
  const out: React.ReactNode[] = [];
  const stack: TextStyle[] = [];
  const links: string[] = [];
  let style: TextStyle = {};
  const restyle = () => {
    style = Object.assign({}, ...stack);
  };

  const push = (open: TextStyle) => {
    stack.push(open);
    restyle();
  };
  const pop = () => {
    stack.pop();
    restyle();
  };

  children.forEach((tok, idx) => {
    const key = `${keyBase}-i${idx}`;
    switch (tok.type) {
      case 'text':
      case 'code_inline': {
        if (!tok.content) break;
        const href = links[links.length - 1];
        const runStyle = tok.type === 'code_inline' ? { ...style, ...styles.codeInline, backgroundColor: theme.codeBg } : style;
        out.push(href
          ? <MarkdownLink key={key} href={href} style={runStyle}>{tok.content}</MarkdownLink>
          : <Text key={key} style={runStyle}>{tok.content}</Text>);
        break;
      }
      // An image is not renderable inline here, and SwiftUI's markdown drops it too. Its alt
      // text is the content, which is at least the words the author meant.
      case 'image':
        if (tok.content) out.push(<Text key={key} style={style}>{tok.content}</Text>);
        break;
      case 'strong_open':
        push(STRONG);
        break;
      case 'em_open':
        push(EM);
        break;
      case 's_open':
        push(STRIKE);
        break;
      case 'link_open': {
        const href = hrefOf(tok);
        links.push(href ?? '');
        push({ color: theme.link, textDecorationLine: 'underline' });
        break;
      }
      case 'strong_close':
      case 'em_close':
      case 's_close':
        pop();
        break;
      case 'link_close':
        links.pop();
        pop();
        break;
      // A soft break is a single newline inside a paragraph. In `breaks` mode (a narration log,
      // where the model's own line structure is the point) it stands as a real newline;
      // otherwise CommonMark says collapse it to a space. A hard break (two trailing spaces or
      // a backslash) is a newline either way.
      case 'softbreak':
        out.push(<Text key={key} style={style}>{breaks ? '\n' : ' '}</Text>);
        break;
      case 'hardbreak':
        out.push(<Text key={key} style={style}>{'\n'}</Text>);
        break;
      default:
        break;
    }
  });
  return out;
}

function InlineText({
  token,
  theme,
  size,
  weight,
  keyBase,
  breaks,
  alignment,
}: {
  token: MarkdownItToken | undefined;
  theme: Theme;
  size: number;
  weight?: 'regular' | 'semibold';
  keyBase: string;
  breaks?: boolean;
  alignment?: TableAlignment;
}) {
  const runs = React.useMemo(
    () => inlineRuns(token?.children ?? null, theme, keyBase, breaks),
    [token, theme, keyBase, breaks]
  );
  return (
    <Text
      style={[
        styles.block,
        { color: theme.text, fontSize: size, lineHeight: leading(size), fontFamily: theme.fontFamily, textAlign: alignment },
        weight === 'semibold' ? styles.semibold : null,
      ]}>
      {runs.length ? runs : (token?.content ?? '')}
    </Text>
  );
}

function CodeBlock({ code, theme }: { code: string; theme: Theme }) {
  return (
    <View style={[styles.codeCard, { backgroundColor: theme.codeBg }]}>
      <Text style={[styles.code, { color: theme.text }]}>{code}</Text>
    </View>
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
  const items: React.ReactNode[] = [];
  let i = 0;
  let n = 1;
  while (i < tokens.length) {
    if (tokens[i].type === 'list_item_open') {
      const close = findClose(tokens, i);
      const inner = tokens.slice(i + 1, close);
      const marker = ordered ? `${n}.` : '•';
      items.push(
        <View key={`${keyBase}-li-${i}`} style={styles.listItem}>
          <Text style={[styles.marker, { color: theme.muted }]}>{marker}</Text>
          {/* `flex: 1` rather than a full-width frame: the marker takes its intrinsic width and
              the content column wraps in what is left, which is what stops a long bullet
              pushing the row past the card. */}
          <View style={styles.listBody}>{renderBlocks(inner, theme, `${keyBase}-li-${i}`, breaks)}</View>
        </View>
      );
      n++;
      i = close + 1;
    } else {
      i++;
    }
  }
  return <View style={styles.list}>{items}</View>;
}

function Blockquote({ children, theme }: { children: React.ReactNode; theme: Theme }) {
  return (
    <View style={[styles.quote, { backgroundColor: theme.codeBg }]}>
      {/* The rule is the twin's own: on iOS the tonal card alone reads as a quote next to
          SwiftUI's type, and on Android the same card is what a code block wears, so the two
          need telling apart. */}
      <View style={[styles.quoteRule, { backgroundColor: theme.muted }]} />
      <View style={styles.quoteBody}>{children}</View>
    </View>
  );
}

function TableBlock({ tokens, theme, keyBase, breaks }: {
  tokens: MarkdownItToken[]; theme: Theme; keyBase: string; breaks?: boolean;
}) {
  const rows = markdownTableRows(tokens);
  return (
    <ScrollView horizontal style={styles.table}>
      <View>
        {rows.map((row, index) => (
          <View key={index} style={[
            styles.tableRow, { borderBottomColor: theme.rule },
            index === rows.length - 1 && { borderBottomWidth: 0 },
            row.header && { backgroundColor: theme.codeBg },
          ]}>
            {row.cells.map((cell, column) => (
              <View key={column} style={styles.tableCell}>
                <InlineText token={cell.inline} theme={theme} size={theme.bodySize ?? 16}
                  weight={row.header ? 'semibold' : 'regular'} alignment={cell.alignment}
                  keyBase={`${keyBase}-${index}-${column}`} breaks={breaks} />
              </View>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function renderBlocks(
  tokens: MarkdownItToken[],
  theme: Theme,
  keyBase: string,
  breaks?: boolean
): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    const key = `${keyBase}-${i}`;
    switch (tok.type) {
      case 'table_open': {
        const close = findClose(tokens, i);
        out.push(<TableBlock key={key} tokens={tokens.slice(i + 1, close)} theme={theme} keyBase={key} breaks={breaks} />);
        i = close + 1;
        break;
      }
      case 'heading_open': {
        const level = Number(tok.tag.slice(1)) || 1;
        out.push(
          <InlineText
            key={key}
            token={tokens[i + 1]}
            theme={theme}
            size={HEADING_SIZE[level] ?? 16}
            weight="semibold"
            keyBase={key}
            breaks={breaks}
          />
        );
        i = findClose(tokens, i) + 1;
        break;
      }
      case 'paragraph_open': {
        out.push(
          <InlineText key={key} token={tokens[i + 1]} theme={theme} size={theme.bodySize ?? 16} keyBase={key} breaks={breaks} />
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
            {renderBlocks(tokens.slice(i + 1, close), theme, key, breaks)}
          </Blockquote>
        );
        i = close + 1;
        break;
      }
      case 'hr': {
        out.push(<View key={key} style={[styles.divider, { backgroundColor: theme.rule }]} />);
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
 *  the view subtrees of everything above the tail (see {@link MarkdownView}). */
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
  fontFamily,
  fontSize,
  color,
}: {
  content: string;
  dark: boolean;
  /** Preserve the source's line structure — every soft line break renders as a real newline instead
   *  of being collapsed into flowing prose. For narration/working logs, where the model's own
   *  line-by-line layout is the content, not incidental wrapping. */
  breaks?: boolean;
  /** Optional presentation overrides for compact native surfaces such as task details. */
  fontFamily?: string;
  fontSize?: number;
  color?: string;
}) {
  const theme = React.useMemo(() => ({
    ...themeFor(dark), fontFamily, bodySize: fontSize,
    ...(color ? { text: color } : {}),
  }), [dark, fontFamily, fontSize, color]);
  // Re-parsing the whole (growing) message on every streamed flush is cheap in JS, but rebuilding
  // every block's view subtree each time is not — late in a long reply it blows the frame budget
  // and text lands in clumps. So cache each rendered block by its source-derived key and reuse the
  // element for any block whose source is unchanged; React sees the same ref and skips it, leaving
  // only the streaming tail block to re-render. Worth keeping on Android: the shim renders a chat
  // turn as a plain RN tree, and a long reply is a lot of Text nodes to reconcile.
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
  }, [content, theme, breaks, references]);

  return <View style={styles.root}>{blocks}</View>;
}

const styles = StyleSheet.create({
  root: { alignSelf: 'stretch', gap: 10 },
  block: { alignSelf: 'stretch' },
  table: { alignSelf: 'stretch', flexGrow: 0, borderRadius: 8 },
  tableRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  tableCell: { width: TABLE_COLUMN_WIDTH, paddingHorizontal: 12, paddingVertical: 10 },
  semibold: { fontWeight: '600' },
  // No size of its own: a nested RN `Text` inherits `fontSize` from its parent, so inline code
  // stays the size of whatever block it sits in rather than shrinking inside a heading.
  codeInline: { fontFamily: 'monospace' },
  codeCard: { alignSelf: 'stretch', paddingHorizontal: 12, paddingVertical: 10, borderRadius: 8 },
  code: { fontFamily: 'monospace', fontSize: 13, lineHeight: 19 },
  list: { alignSelf: 'stretch', gap: 6 },
  listItem: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  listBody: { flex: 1, gap: 4 },
  marker: { fontSize: 16, lineHeight: leading(16) },
  quote: { alignSelf: 'stretch', flexDirection: 'row', borderRadius: 6, overflow: 'hidden' },
  quoteRule: { width: 3 },
  quoteBody: { flex: 1, gap: 6, paddingHorizontal: 12, paddingVertical: 8 },
  divider: { alignSelf: 'stretch', height: StyleSheet.hairlineWidth },
});
