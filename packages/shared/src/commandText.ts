/**
 * Instruction text handling shared by the phone and the API, so both split an instruction into the
 * same clauses: the phone carries out the ones it can by itself and sends the rest.
 */

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

const COURTESY = /^(?:(?:hey|ok(?:ay)?|so|um+|uh+|jev|please)\b[\s,]*)*(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i;
const CLAUSE_VERBS = 'go|open|show|take|navigate|add|create|make|complete|finish|mark|move|put|reschedule|push|postpone|set|start|reopen|find|list|what|which|tick|check|file|delete|repeat|recur|remind';
const CLAUSE_BREAK = new RegExp(`\\s*(?:[,;]\\s*(?:and\\s+)?(?:then\\s+)?|\\s+(?:and\\s+then|then|after\\s+that|and\\s+also|and)\\s+)(?=(?:${CLAUSE_VERBS})\\b)`, 'i');

/** Courtesy words removed, trailing punctuation dropped. Speech transcripts arrive punctuated. */
export function normalizeInstruction(text: string): string {
  return clean(text).replace(COURTESY, '').replace(/[.!?]+$/, '').trim() || clean(text);
}

/**
 * Where an instruction could be several. Only proposes: a clause must start with a command verb,
 * so "buy bread and milk" stays whole, and Jev decides whether the proposal is right.
 */
export function proposeClauses(text: string): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const clauses = sentences.flatMap((s) => s.split(CLAUSE_BREAK)).map((s) => normalizeInstruction(s)).filter(Boolean);
  return clauses.length > 1 ? clauses.slice(0, 6) : [];
}
