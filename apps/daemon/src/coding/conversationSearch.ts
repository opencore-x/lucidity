import {
  CONVERSATION_SEARCH_BATCH, CONVERSATION_SEARCH_HITS, conversationSearchExcerpt, conversationSearchMatches,
  conversationSearchPattern, type ConversationSearchRequest, type ConversationSearchResult,
} from '@lucidity/shared';
import type { ConversationSearchRow, RuntimeStore } from '../runtimeStore.js';

const TEXT_LIMIT = 48_000;
const FRAME_LIMIT = 2_048;
const STEERING_LIMIT = 32;
const STEERING_RECORD_LIMIT = 2 * TEXT_LIMIT;
type SavedText = { role: 'user' | 'assistant'; text: string };

function turnText(store: RuntimeStore, row: ConversationSearchRow) {
  const messages: SavedText[] = [];
  const id = row.id;
  let partial = false;
  let remaining = TEXT_LIMIT;
  const add = (role: SavedText['role'], text?: string | null) => {
    if (!text?.trim()) return;
    if (text.length > remaining) partial = true;
    if (remaining > 0) messages.push({ role, text: text.slice(0, remaining) });
    remaining = Math.max(0, remaining - text.length);
  };
  if (row.queueAction) return { messages, partial };
  add('user', row.prompt);
  const steering = <T>(bucket: string): Record<string, T> => {
    const record = store.conversationSearchRecord(bucket, id, STEERING_RECORD_LIMIT);
    if (!record) return {};
    if (record.length > STEERING_RECORD_LIMIT) {
      partial = true;
      return {};
    }
    return JSON.parse(record);
  };
  const boundaries = steering<number>('steering-boundaries');
  const defaultBoundary = row.outcome ? row.cursor - 1 : row.cursor;
  const instructions = [
    ...Object.entries(steering<string>('overview-steering'))
      .map(([id, prompt]) => ({ prompt, afterSeq: boundaries?.[id] ?? defaultBoundary })),
    ...Object.values(steering<{ prompt: string; afterSeq: number }>('queued-steering')),
  ].sort((a, b) => a.afterSeq - b.afterSeq);
  if (!instructions.length && row.outcome === 'done' && row.reply !== null) {
    add('assistant', row.reply);
  } else {
    if (row.cursor > FRAME_LIMIT || instructions.length > STEERING_LIMIT) partial = true;
    let text = '';
    let index = 0;
    const split = (seq: number) => {
      while (index < Math.min(instructions.length, STEERING_LIMIT) && instructions[index]!.afterSeq < seq) {
        add('assistant', text);
        add('user', instructions[index++]!.prompt);
        text = '';
      }
    };
    // Limit the aggregate fetched text as well as the number of events.
    let read = 0;
    for (const { seq, text: delta } of store.conversationSearchFrames(id, row.cursor, FRAME_LIMIT, 4_096)) {
      split(seq);
      if (typeof delta !== 'string') continue;
      read += delta.length;
      if (read > TEXT_LIMIT) { partial = true; break; }
      text += delta.slice(0, 4_096);
      if (delta.length > 4_096) { partial = true; break; }
    }
    if (row.outcome) split(row.cursor);
    if (row.outcome === 'done' && row.reply !== null) text = row.reply;
    add('assistant', text);
    split(Infinity);
  }
  return { messages, partial };
}

function searchableText(text: string, query: string) {
  // A phrase can span inline Markdown. Queries containing the delimiters
  // search the original text so the delimiters themselves remain findable.
  return /[~*_`]/.test(query) ? text : text.replace(/\*\*|__|~~|`/g, '');
}

function occurrenceContext(turn: SavedText[], query: string, pattern: RegExp, index: number | 'last') {
  let total = 0;
  let selected: { messageIndex: number; role: SavedText['role']; text: string; match: [number, number] } | undefined;
  for (const [messageIndex, message] of turn.entries()) {
    const text = searchableText(message.text, query);
    for (const hit of conversationSearchMatches(text, pattern)) {
      if (index === 'last' || index === total)
        selected = { messageIndex, role: message.role, text, match: [hit.index, hit.index + hit[0].length] };
      total++;
    }
  }
  if (!selected) throw new Error('This turn changed during search. Try searching again.');
  const first = Math.max(0, selected.messageIndex - 2);
  const messages = turn.slice(first, selected.messageIndex + 3).map(({ role, text }, offset) =>
    first + offset === selected.messageIndex
      ? conversationSearchExcerpt(role, selected.text, selected.match)
      : conversationSearchExcerpt(role, text));
  return { messages, total, index: index === 'last' ? total - 1 : index };
}

export function searchConversation(store: RuntimeStore, conversation: string, revision: string, clearedThrough: string | undefined,
  input: ConversationSearchRequest): ConversationSearchResult {
  const pattern = conversationSearchPattern(input.query);
  if (input.kind === 'context' || input.kind === 'occurrence') {
    const ids = store.conversationSearchIds(conversation, clearedThrough, 2, { around: input.turnId });
    const idIndex = ids.indexOf(input.turnId);
    const turn = (id: string) => turnText(store, store.conversationSearchText(id, TEXT_LIMIT)).messages;
    const occurrence = occurrenceContext(turn(input.turnId), input.query, pattern, input.kind === 'occurrence' ? input.index : 0);
    const neighbors = (id: string) => turn(id).slice(-2).map(({ role, text }) => conversationSearchExcerpt(role, text));
    const messages = [
      ...ids.slice(0, idIndex).flatMap(neighbors), ...occurrence.messages, ...ids.slice(idIndex + 1).flatMap(neighbors),
    ];
    return input.kind === 'context' ? { kind: 'context', revision, turnId: input.turnId, messages }
      : { kind: 'occurrence', revision, turnId: input.turnId, messages, index: occurrence.index, total: occurrence.total };
  }
  const reverse = input.kind === 'scan-newer';
  const ids = store.conversationSearchIds(conversation, clearedThrough, CONVERSATION_SEARCH_BATCH + 1,
    reverse ? { newer: true, after: input.after } : { before: input.before });
  const hits: string[] = [];
  let scanned = 0;
  let partial = false;
  const deadline = performance.now() + 12;
  for (const id of ids.slice(0, CONVERSATION_SEARCH_BATCH)) {
    scanned++;
    const turn = turnText(store, store.conversationSearchText(id, TEXT_LIMIT));
    partial ||= turn.partial;
    if (turn.messages.some(message => !conversationSearchMatches(searchableText(message.text, input.query), pattern).next().done)) hits.push(id);
    if (hits.length === CONVERSATION_SEARCH_HITS || performance.now() > deadline) break;
  }
  const next = scanned < ids.length ? ids[scanned - 1] : undefined;
  return reverse ? { kind: 'scan-newer', revision, hits, partial, nextAfter: next }
    : { kind: 'scan', revision, hits, partial, nextBefore: next };
}
