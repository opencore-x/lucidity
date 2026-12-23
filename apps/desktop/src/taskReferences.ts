import { PROJECT_KEY_MAX_LENGTH, PROJECT_KEY_MIN_LENGTH } from '@lucidity/shared';

export type TaskReferenceSegment = { text: string; reference: boolean };

// Uppercase hyphenated numbers that are standards, encodings or model names rather than tasks.
// The project key pattern allows these, so a reply mentioning UTF-8 or SHA-256 would otherwise light up.
const NOT_TASK_KEYS = new Set([
  'AES', 'ARM', 'BS', 'CP', 'CVE', 'CWE', 'DDR', 'ECMA', 'ES', 'FIPS', 'GMT', 'GPT', 'HTTP', 'IEC',
  'IEEE', 'IPV', 'ISO', 'LTE', 'MD', 'PCIE', 'RFC', 'RSA', 'SHA', 'SSL', 'TLS', 'UTC', 'UTF', 'WCAG', 'X86',
]);

// Mirrors the API's identifier route (`[A-Z][A-Z0-9]{1,5}-\d+`), as a standalone word. A path,
// filename, branch or version on either side (`docs/LUCI-1`, `LUCI-1.ts`, `LUCI-1/fix`, `LUCI-1-fix`,
// `GPT-5.5`, `CVE-2024-1234`) means it is part of something else. Sentence punctuation followed by a
// space or the end of the text (`LUCI-1. Next`, `(LUCI-1)`) still counts.
const pattern = new RegExp(
  `(?<![\\w./\\\\#@-])([A-Z][A-Z0-9]{${PROJECT_KEY_MIN_LENGTH - 1},${PROJECT_KEY_MAX_LENGTH - 1}})-([1-9]\\d{0,6})(?![\\w/\\\\]|[-.:]\\w)`,
  'g',
);

export function splitTaskReferences(text: string): TaskReferenceSegment[] {
  const segments: TaskReferenceSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (NOT_TASK_KEYS.has(match[1]!)) continue;
    const start = match.index!;
    if (start > last) segments.push({ text: text.slice(last, start), reference: false });
    segments.push({ text: match[0], reference: true });
    last = start + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last), reference: false });
  return segments;
}

export const TASK_REFERENCE_CLASS = 'task-reference';
export const TASK_REFERENCE_KEY_CLASS = 'task-reference-key';

/** Splits LUCI-638 into its `LUCI-` key and `638` number, so the key can be drawn quieter. */
export function taskReferenceParts(reference: string) {
  const at = reference.lastIndexOf('-') + 1;
  return { key: reference.slice(0, at), number: reference.slice(at) };
}

type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[]; data?: Record<string, unknown> };

// Links keep their own styling, and code spans and blocks carry `value` rather than text children,
// so references inside them stay literal.
const skipParents = new Set(['link', 'linkReference', 'definition']);

function wrap(node: MarkdownNode) {
  if (!node.children || skipParents.has(node.type)) return;
  node.children = node.children.flatMap(child => {
    if (child.type !== 'text' || !child.value) { wrap(child); return [child]; }
    const segments = splitTaskReferences(child.value);
    if (!segments.some(segment => segment.reference)) return [child];
    return segments.map(segment => {
      if (!segment.reference) return { type: 'text', value: segment.text };
      const { key, number } = taskReferenceParts(segment.text);
      return { type: 'taskReference', data: { hName: 'span', hProperties: { className: [TASK_REFERENCE_CLASS] } }, children: [
        { type: 'taskReferenceKey', data: { hName: 'span', hProperties: { className: [TASK_REFERENCE_KEY_CLASS] } }, children: [{ type: 'text', value: key }] },
        { type: 'text', value: number },
      ] };
    });
  });
}

/** Remark plugin that wraps task identifiers in transcript Markdown with a styled span. */
export function remarkTaskReferences() {
  return (tree: MarkdownNode) => wrap(tree);
}
