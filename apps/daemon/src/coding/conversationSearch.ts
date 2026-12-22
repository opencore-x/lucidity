import {
  CONVERSATION_SEARCH_BATCH, CONVERSATION_SEARCH_HITS, conversationSearchExcerpt, conversationSearchHit,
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

function matchingText({ role, text }: SavedText, pattern: RegExp) {
  const literal = conversationSearchHit(text, pattern);
  if (literal) return { role, text, match: literal };
  // Find phrases spanning common inline Markdown, e.g. "**Trail** marker".
  const plain = text.replace(/\*\*|__|~~|[\x60]/g, '');
  return { role, text: plain, match: conversationSearchHit(plain, pattern) };
}

export function searchConversation(store: RuntimeStore, conversation: string, revision: string, clearedThrough: string | undefined,
  input: ConversationSearchRequest): ConversationSearchResult {
  const pattern = conversationSearchPattern(input.query);
  if (input.kind === 'context') {
    const ids = store.conversationSearchIds(conversation, clearedThrough, 2, { around: input.turnId });
    const messages = ids.flatMap(id => {
      const { messages } = turnText(store, store.conversationSearchText(id, TEXT_LIMIT));
      if (id !== input.turnId) return messages.slice(-2).map(({ role, text }) => conversationSearchExcerpt(role, text));
      const matches = messages.map(message => matchingText(message, pattern));
      const index = matches.findIndex(message => message.match);
      if (index < 0) throw new Error('This turn changed during search. Try searching again.');
      return matches.slice(Math.max(0, index - 2), index + 3).map(({ role, text, match }) => conversationSearchExcerpt(role, text, match));
    });
    return { kind: 'context', revision, turnId: input.turnId, messages };
  }
  const ids = store.conversationSearchIds(conversation, clearedThrough, CONVERSATION_SEARCH_BATCH + 1, { before: input.before });
  const hits: string[] = [];
  let scanned = 0;
  let partial = false;
  const deadline = performance.now() + 12;
  for (const id of ids.slice(0, CONVERSATION_SEARCH_BATCH)) {
    scanned++;
    const turn = turnText(store, store.conversationSearchText(id, TEXT_LIMIT));
    partial ||= turn.partial;
    if (turn.messages.some(message => matchingText(message, pattern).match)) hits.push(id);
    if (hits.length === CONVERSATION_SEARCH_HITS || performance.now() > deadline) break;
  }
  return { kind: 'scan', revision, hits, partial, nextBefore: scanned < ids.length ? ids[scanned - 1] : undefined };
}
