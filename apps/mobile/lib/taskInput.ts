/** Keep original offsets so quick-add chips can rewrite the title without touching the body. */
export function taskTitleInput(text: string): string {
  const start = text.search(/\S/);
  if (start < 0) return text;
  const newline = text.slice(start).search(/[\r\n\u2028\u2029]/);
  return newline < 0 ? text : text.slice(0, start + newline);
}

export function splitTaskInput(text: string): { title: string; description?: string } {
  const title = taskTitleInput(text);
  const description = text.slice(title.length)
    .replace(/\r\n?|\u2028|\u2029/g, '\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd();
  return { title: title.trim(), ...(description ? { description } : {}) };
}
