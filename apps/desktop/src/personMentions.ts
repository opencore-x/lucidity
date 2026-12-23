import type { AgentHandoff, ParticipantIdentity } from '@lucidity/shared';

export type MentionPerson = Pick<ParticipantIdentity, 'id' | 'name' | 'handle' | 'avatarUrl'>;
export type PersonMentionSegment = { text: string; person?: MentionPerson; given?: string; rest?: string };

/** Profiles have no given-name field, so use the saved display name's first word. */
export function givenName(name: string): string {
  return name.trim().split(/\s+/u)[0] ?? '';
}

/**
 * The people a message may name: trusted participants of its turn, once each. Two different
 * people who share a first name are dropped, since prose cannot say which one it means.
 */
export function mentionPeople(people: readonly (MentionPerson | null | undefined)[]): MentionPerson[] {
  const unique = new Map<string, MentionPerson>();
  for (const person of people) if (person && !unique.has(person.id)) unique.set(person.id, person);
  const byName = new Map<string, number>();
  for (const person of unique.values()) {
    const key = givenName(person.name).toLocaleLowerCase();
    byName.set(key, (byName.get(key) ?? 0) + 1);
  }
  return [...unique.values()].filter(person => {
    const given = givenName(person.name);
    return [...given].length >= 2 && byName.get(given.toLocaleLowerCase()) === 1;
  });
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function personPattern(person: MentionPerson) {
  const [given, ...rest] = person.name.trim().split(/\s+/u);
  // Any leading part of the saved surname, so "Arjun Kumar" still matches Arjun Kumar Mehta.
  const surname = `(${rest.reduceRight((inner, word) => `(?:\\s+${escape(word)}${inner})?`, '')})`;
  // A standalone word: not part of a handle, path, email, filename or hyphenated word.
  // Sentence punctuation and possessives (Arjun's, Arjun’s) still count.
  return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_@./\\\\-])(${escape(given!)})${surname}(?![\\p{L}\\p{N}\\p{M}_-]|[.@/\\\\][\\p{L}\\p{N}])`, 'giu');
}

const OTHER_SURNAME = /^[ \t\u00a0]+\p{Lu}\p{Ll}/u;

/**
 * Find first names (optionally followed by the rest of the saved name) of the given people.
 * A lowercase word only counts when the saved name is written that way, so "will" never
 * becomes Will. The segments join back into the original text.
 */
export function splitPersonMentions(text: string, people: readonly MentionPerson[]): PersonMentionSegment[] {
  const found: { index: number; length: number; person: MentionPerson; given: string; rest: string }[] = [];
  for (const person of people) {
    const saved = givenName(person.name);
    for (const match of text.matchAll(personPattern(person))) {
      const word = match[1]!;
      if (word !== saved && /^\p{Ll}/u.test(word)) continue;
      // "Arjun Patel" names someone other than Arjun Mehta. A saved one-word name cannot tell.
      const matchedRest = (match[2] ?? '').trim().split(/\s+/u).filter(Boolean).length;
      const savedRest = person.name.trim().split(/\s+/u).length - 1;
      if (matchedRest < savedRest && OTHER_SURNAME.test(text.slice(match.index! + match[0].length))) continue;
      found.push({ index: match.index!, length: match[0].length, person, given: word, rest: match[2] ?? '' });
    }
  }
  found.sort((a, b) => a.index - b.index || b.length - a.length);
  const segments: PersonMentionSegment[] = [];
  let last = 0;
  for (const mention of found) {
    if (mention.index < last) continue;
    if (mention.index > last) segments.push({ text: text.slice(last, mention.index) });
    segments.push({ text: text.slice(mention.index, mention.index + mention.length), person: mention.person,
      given: mention.given, ...(mention.rest ? { rest: mention.rest } : {}) });
    last = mention.index + mention.length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments;
}

export const PERSON_MENTION_CLASS = 'person-mention-slot';
export const PERSON_MENTION_REST_CLASS = 'person-mention-rest';

type MarkdownNode = { type: string; value?: string; children?: MarkdownNode[]; data?: Record<string, unknown>;
  position?: { start: { offset?: number } } };

/** What the last parse rendered: each person's first mention, in order, and whether it is the
 * message's opening words. Only a rendered control counts; a name in code or a link does not. */
export type PersonMentionReport = { first: { id: string; opening: boolean }[] };

// Link text keeps its own target, and code spans and blocks carry `value` rather than text
// children, so names inside them stay literal.
const skipParents = new Set(['link', 'linkReference', 'definition']);

function mentionNode(segment: PersonMentionSegment, first: boolean): MarkdownNode {
  return {
    type: 'personMention',
    data: { hName: 'span', hProperties: { className: [PERSON_MENTION_CLASS], dataPersonId: segment.person!.id, ...(first ? { dataFirst: 'true' } : {}) } },
    children: [
      { type: 'text', value: segment.given! },
      ...(segment.rest ? [{ type: 'personMentionRest', data: { hName: 'span', hProperties: { className: [PERSON_MENTION_REST_CLASS], ariaHidden: 'true' } },
        children: [{ type: 'text', value: segment.rest }] }] : []),
    ],
  };
}

/** Remark plugin marking first names of a turn's trusted participants. Only the first
 * mention of each person is flagged; the renderer gives that one the profile control.
 * `report`, when given, is rewritten on every parse. */
export function remarkPersonMentions({ people = [], report }: { people?: readonly MentionPerson[]; report?: PersonMentionReport } = {}) {
  return (tree: MarkdownNode, file?: { value?: unknown }) => {
    if (report) report.first = [];
    if (!people.length) return;
    const raw = typeof file?.value === 'string' ? file.value : '';
    const opening = raw.length - raw.trimStart().length;
    const seen = new Set<string>();
    const wrap = (node: MarkdownNode) => {
      if (!node.children || skipParents.has(node.type)) return;
      node.children = node.children.flatMap(child => {
        if (child.type !== 'text' || !child.value) { wrap(child); return [child]; }
        const segments = splitPersonMentions(child.value, people);
        if (!segments.some(segment => segment.person)) return [child];
        let offset = 0;
        return segments.map(segment => {
          const start = offset;
          offset += segment.text.length;
          if (!segment.person) return { type: 'text', value: segment.text };
          const first = !seen.has(segment.person.id);
          seen.add(segment.person.id);
          if (first && report) {
            // Escapes and entities can shift a text node's value against the source, so only
            // an exact match at the first visible character counts as the opening words.
            const at = (child.position?.start.offset ?? -1) + start;
            report.first.push({ id: segment.person.id, opening: at === opening && raw.startsWith(segment.text, at) });
          }
          return mentionNode(segment, first);
        });
      });
    };
    wrap(tree);
  };
}

/**
 * Who a Code message may name inline. An incoming handoff carries its owner and approver from
 * the authenticated account. A linked reply answers a message this computer's account sent, so
 * that account is its source. Nothing else is looked up from the prose.
 */
export function messageMentionPeople(message: { agentHandoff?: Pick<AgentHandoff, 'owner' | 'approvedBy'>; agentReport?: unknown },
  account?: MentionPerson | null): MentionPerson[] {
  if (message.agentHandoff) return mentionPeople([message.agentHandoff.owner, message.agentHandoff.approvedBy]);
  if (message.agentReport) return mentionPeople([account]);
  return [];
}
