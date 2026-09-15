import {
  CARD_SYMBOL_NAMES,
  validatedCardSegments,
  type CardStatementSegment,
  type CardSymbol,
} from '@lucidity/shared';

const symbols = new Set<string>(CARD_SYMBOL_NAMES);

/** Parse the small card-only authoring language; never render arbitrary Markdown or HTML. */
export function parseCardStatement(source: string): {
  text: string;
  segments?: CardStatementSegment[];
} {
  if (!source.includes('**') && !/\[icon:/i.test(source))
    return { text: source };

  const runs: CardStatementSegment[] = [];
  const tokens = /\*\*|\[icon:\s*([a-z-]+)\s*\][ \t]*/gi;
  let cursor = 0;
  let iconCount = 0;
  let hasEmphasis = false;
  let emphasis = false;
  const append = (text: string, emphasis = false) => {
    const clean = text.replace(/\*\*/g, '');
    if (clean) runs.push({ text: clean, emphasis });
  };

  for (const token of source.matchAll(tokens)) {
    append(source.slice(cursor, token.index), emphasis);
    if (token[0] === '**') {
      // Ignore an unmatched opening marker instead of leaking it into the visible text.
      emphasis = !emphasis && source.indexOf('**', token.index! + 2) !== -1;
      hasEmphasis ||= emphasis;
    } else {
      const name = token[1]!.toLowerCase();
      if (symbols.has(name) && iconCount < 2) {
        runs.push({ symbol: name as CardSymbol });
        iconCount += 1;
      }
    }
    cursor = token.index! + token[0].length;
  }
  append(source.slice(cursor), emphasis);

  // Icons are decorative; they neither enter the plain sentence nor affect its whitespace.
  const textRuns = runs.filter((run) => 'text' in run);
  if (textRuns[0]) textRuns[0].text = textRuns[0].text.trimStart();
  const last = textRuns.at(-1);
  if (last) last.text = last.text.trimEnd();
  if (!hasEmphasis)
    textRuns.forEach((run) => {
      run.emphasis = true;
    });
  const nonempty = runs.filter(
    (run) => !('text' in run) || run.text.length > 0,
  );
  const text = nonempty.map((run) => ('text' in run ? run.text : '')).join('');
  const segments =
    hasEmphasis || iconCount > 0
      ? validatedCardSegments(text, nonempty)
      : undefined;
  return { text, ...(segments ? { segments } : {}) };
}
