import { createContext } from 'react';
import type { MarkdownItToken } from 'markdown-it';
import { splitCodeReferences, splitTaskReferences, type GitHubRepository } from '@lucidity/shared';

/**
 * Present only in the Code transcript. `repository` comes from the conversation's trusted
 * `htmlUrl`; without it a bare `#232` stays text.
 */
export const CodeReferenceContext = createContext<{ repository?: GitHubRepository } | null>(null);

export type CodeReferenceOptions = { repository?: GitHubRepository; tasks: boolean };

// Inline Markdown that already means something else: code spans, autolinks and inline HTML,
// links and images, and bare URLs. References inside them keep their literal text.
function skipAt(text: string, i: number): number | undefined {
  const char = text[i];
  if (char === '\\') return Math.min(i + 2, text.length);
  if (char === '`') {
    const run = /^`+/.exec(text.slice(i))![0];
    const close = text.indexOf(run, i + run.length);
    // A run longer than the opener is not a closer, so look for an exact match.
    for (let at = close; at !== -1; at = text.indexOf(run, at + 1)) {
      if (text[at - 1] !== '`' && text[at + run.length] !== '`') return at + run.length;
    }
    return i + run.length;
  }
  if (char === '<') {
    const tag = /^<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*|[^\s<>@]+@[^\s<>]+|\/?[A-Za-z][^<>]*|!--[\s\S]*?--)>/.exec(text.slice(i));
    return tag ? i + tag[0].length : undefined;
  }
  if (char === '[' || (char === '!' && text[i + 1] === '[')) {
    const open = char === '!' ? i + 1 : i;
    const label = closing(text, open, '[', ']');
    if (label === undefined) return;
    if (text[label + 1] === '(') {
      const target = closing(text, label + 1, '(', ')');
      if (target !== undefined) return target + 1;
    }
    if (text[label + 1] === '[') {
      const target = closing(text, label + 1, '[', ']');
      if (target !== undefined) return target + 1;
    }
    return; // Bare brackets are text.
  }
  if (/^(?:https?:\/\/|www\.|mailto:)/i.test(text.slice(i, i + 8)) && !/[\w.@/-]/.test(text[i - 1] ?? ' ')) {
    const end = /^[^\s<]*/.exec(text.slice(i))![0].length;
    return i + end;
  }
}

function closing(text: string, start: number, open: string, close: string): number | undefined {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue; }
    if (text[i] === '`' && open === '[') {
      const skipped = skipAt(text, i)!;
      i = skipped - 1;
      continue;
    }
    if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return i;
  }
}

// Emphasis delimiters around a reference (`**LUCI-1**`, `_#2_`) are not part of the word.
// An underscore between word characters is (`snake_case#1`), as CommonMark says.
function maskDelimiters(text: string) {
  return text.replace(/[*~]/g, ' ').replace(/_+/g, (run, at: number) =>
    /\w/.test(text[at - 1] ?? ' ') && /\w/.test(text[at + run.length] ?? ' ') ? run : ' '.repeat(run.length));
}

const escapeLabel = (label: string) => label.replace(/[\\`*_~[\]<>]/g, '\\$&');

function linkText(text: string, options: CodeReferenceOptions) {
  const masked = maskDelimiters(text);
  const segments = options.repository ? splitCodeReferences(masked, options.repository) : splitTaskReferences(masked);
  let at = 0;
  return segments.map(({ text: piece, reference }) => {
    const original = text.slice(at, at += piece.length);
    if (reference?.kind === 'issue') return `[${escapeLabel(original)}](${reference.url})`;
    if (reference?.kind === 'task' && options.tasks) return `[${original}](/task/${reference.identifier})`;
    return original;
  }).join('');
}

/** One inline Markdown span with its task and issue references turned into links. */
export function linkInlineReferences(content: string, options: CodeReferenceOptions): string {
  if (!options.tasks && !options.repository) return content;
  let out = '';
  let text = '';
  for (let i = 0; i < content.length;) {
    const end = skipAt(content, i);
    if (end === undefined) { text += content[i++]; continue; }
    out += linkText(text, options) + content.slice(i, end);
    text = '';
    i = end;
  }
  return out + linkText(text, options);
}

/**
 * Rewrites the inline spans of parsed blocks in place. Block structure (fences, indented code,
 * HTML blocks) is already settled, so only paragraphs, headings and table cells change.
 * iOS hands `content` to SwiftUI; Android renders `children`, so both are replaced.
 */
export function linkTokenReferences(tokens: MarkdownItToken[], options: CodeReferenceOptions,
  parseInline: (content: string) => MarkdownItToken[]) {
  if (!options.tasks && !options.repository) return tokens;
  for (const token of tokens) {
    if (token.type !== 'inline') continue;
    const content = linkInlineReferences(token.content, options);
    if (content === token.content) continue;
    token.content = content;
    token.children = parseInline(content)[0]?.children ?? token.children;
  }
  return tokens;
}
