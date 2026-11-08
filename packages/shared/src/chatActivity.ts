// Original set, in the spirit of (not copied from) Claude Code's rotating spinner
// verbs — a plain "Thinking…" the whole time a turn is unpredictaby long reads as
// stuck; cycling a few playful words in Lucid's own voice feels alive instead.
export const THINKING_WORDS = [
  'Thinking',
  'Mulling',
  'Pondering',
  'Sifting',
  'Weighing it up',
  'Chewing on it',
  'Piecing it together',
  'Untangling',
  'Working it out',
  'Turning it over',
];

/** `12s`, or `2m 05s` once a turn runs past a minute — coding turns can be long. */
export function formatElapsed(secs: number): string {
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  return `${m}m ${String(secs % 60).padStart(2, '0')}s`;
}

/** One tool call, anchored to the `text` offset it fired at. */
export type ToolMark = { name: string; afterChars: number };
/** Which orb animation fits what Lucid is doing this instant. A read/search tool in flight reads as
 *  `searching`; an edit/write/run tool as `solving`; prose streaming with no tool as `shaping`; and
 *  the bare pre-token wait (or anything unrecognised) as `working`. Chat only uses these four of the
 *  orb's six states — `listening`/`composing` belong to the voice surface. */
export function orbStateForTurn(
  tools: ToolMark[] | undefined,
  hasText: boolean
): 'searching' | 'solving' | 'shaping' | 'working' {
  const last = tools && tools.length ? tools[tools.length - 1]!.name.toLowerCase() : '';
  if (last) {
    if (/read|grep|glob|search|fetch|list|explore|find|web|get|todo|ls/.test(last))
      return 'searching';
    if (
      /edit|write|patch|apply|bash|notebook|create|delete|move|run|update|command|multi/.test(last)
    )
      return 'solving';
    return 'working';
  }
  return hasText ? 'shaping' : 'working';
}

/** The label a reply's one tool line carries. Mid-turn only the tool in flight is worth naming;
 *  once the turn settles, only the tally is. */
export function toolLineLabel(tools: ToolMark[], working: boolean): string {
  const rest = tools.length - 1;
  return working
    ? `${tools[tools.length - 1]!.name}…`
    : rest === 0
      ? `${tools[0]!.name} used`
      : `${tools[0]!.name} and ${rest} more tool${rest === 1 ? '' : 's'} used`;
}
