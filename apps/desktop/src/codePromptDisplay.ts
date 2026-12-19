const words = new Intl.Segmenter(undefined, { granularity: 'word' });
const sentenceEnd = /[.!?…。！？؟।]$/u;
const codeSyntax = /[{};=<>\\|]|(?:^|\s)--?\p{L}/u;
const indentedLine = /^(?: {4}| {0,3}\t)[ \t]*\S/;

/** Recover a lone leading prose line that Markdown would treat as indented code. */
export function codePromptDisplay(text: string) {
  if (!/^[ \t\r\n]/.test(text)) return;
  const start = text.search(/[^ \t\r\n]/);
  if (start < 0) return;
  const offset = Math.max(text.lastIndexOf('\n', start - 1), text.lastIndexOf('\r', start - 1)) + 1;
  const indent = text.slice(offset, start);
  if (indent.length < 4 && !indent.includes('\t')) return;

  const firstBreak = text.slice(start).search(/[\r\n]/);
  const end = firstBreak < 0 ? text.length : start + firstBreak;
  const line = text.slice(start, end).trimEnd();
  if (!/^\p{L}/u.test(line)) return;
  const next = text.slice(end).replace(/^(?:\r\n|[\r\n])/, '');
  // Consecutive indented lines can be an intentional code or output sample.
  if (indentedLine.test(next.split(/[\r\n]/, 1)[0])) return;

  // Inline Markdown may contain code syntax without making the whole line code.
  const prose = line.replace(/`[^`]+`|\[[^\[\]]+\]\([^()]+\)/g, ' ');
  if (codeSyntax.test(prose)) return;
  const endsSentence = sentenceEnd.test(line);
  const titleCase = /^\p{Lu}\p{Ll}/u.test(line);
  const nextParagraph = /^[ \t]*(?:\r\n|[\r\n])\p{L}/u.test(next);
  if (!endsSentence && !titleCase && !nextParagraph) return;
  const minimum = endsSentence ? 4 : titleCase ? 6 : 10;
  let count = 0;
  for (const word of words.segment(prose)) {
    if (word.isWordLike && /^\p{L}/u.test(word.segment) && ++count >= minimum)
      return { text: text.slice(0, offset) + text.slice(start), offset, indent };
  }
}
