import { splitCodeReferences, splitTaskReferences as splitTasks, type GitHubRepository } from '@lucidity/shared';

export type TaskReferenceSegment = { text: string; reference: boolean };

export function splitTaskReferences(text: string): TaskReferenceSegment[] {
  return splitTasks(text).map(segment => ({ text: segment.text, reference: !!segment.reference }));
}

export const TASK_REFERENCE_CLASS = 'task-reference';

type MarkdownNode = { type: string; value?: string; url?: string; children?: MarkdownNode[]; data?: Record<string, unknown> };

// Links keep their own targets, and code spans and blocks carry `value` rather than text children,
// so references inside them stay literal.
const skipParents = new Set(['link', 'linkReference', 'definition']);

function wrap(node: MarkdownNode, repository?: GitHubRepository) {
  if (!node.children || skipParents.has(node.type)) return;
  node.children = node.children.flatMap(child => {
    if (child.type !== 'text' || !child.value) { wrap(child, repository); return [child]; }
    const segments = splitCodeReferences(child.value, repository);
    if (!segments.some(segment => segment.reference)) return [child];
    return segments.map(({ text, reference }): MarkdownNode => {
      const value = [{ type: 'text', value: text }];
      if (reference?.kind === 'issue') return { type: 'link', url: reference.url, children: value };
      if (reference?.kind === 'task') return { type: 'taskReference', children: value, data: { hName: 'span',
        hProperties: { className: [TASK_REFERENCE_CLASS], dataTaskIdentifier: reference.identifier } } };
      return { type: 'text', value: text };
    });
  });
}

/** Remark plugin that marks task identifiers and, for a GitHub workspace, links issue references. */
export function remarkCodeReferences(options: { repository?: GitHubRepository } = {}) {
  return (tree: MarkdownNode) => wrap(tree, options.repository);
}

/** Remark plugin that wraps task identifiers in transcript Markdown with a styled span. */
export function remarkTaskReferences() {
  return (tree: MarkdownNode) => wrap(tree);
}

/** Link semantics for a task chip: it opens on click, Enter or Space, and its text stays selectable. */
export function taskReferenceProps(identifier: string, open: (identifier: string) => void) {
  return {
    role: 'link', tabIndex: 0, title: `Open ${identifier}`,
    onClick: () => open(identifier),
    onKeyDown: (event: { key: string; preventDefault: () => void }) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      open(identifier);
    },
  } as const;
}
