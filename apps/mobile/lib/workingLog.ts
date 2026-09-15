/** Both providers can stream their final answer after the progress narration, then send
 * it again as the completed result. Keep only the narration in the working disclosure.
 * Also used at render time so transcripts saved before this fix display correctly. */
export function workingLogText(log: string | undefined, answer: string): string | undefined {
  const streamed = log?.trimEnd() ?? '';
  const final = answer.trim();
  const working =
    final && streamed.endsWith(final) ? streamed.slice(0, -final.length).trimEnd() : streamed;
  return working.trim() ? working : undefined;
}
