import { recallTerms } from '@lucidity/shared';

const historical = /\b(remember|recall|decid\w*|previous\w*|earlier|last time|leave|left|context|history|why|resume|continue|agreed?|unfinished|still|next|already|yet|status|fixed|resolved|shipped|deployed|implemented|completed|approved|merged|reverted|cancelled|canceled|deferred)\b/i;
const statusQuestion = /\b(did|have|has|had|was|were)\b.{0,120}\b(fix|ship|deploy|implement|complete|approve|merge|revert|cancel|defer)\b/i;
const pastTime = /\b(yesterday|last\s+(?:night|week|month|year|visit|meeting|trip)|\d+\s+days?\s+ago)\b/i;
const pastQuestion = /\b(?:what|which|how many|how much|when|where|who)\b.{0,80}\b(?:did|had|was|were)\s+(?:we|i)\b/i;
export const needsRecall = (query: string) => historical.test(query) || statusQuestion.test(query) || pastTime.test(query) || pastQuestion.test(query);

/** A Code checkout is a default hint, not the scope of a private real-world visit. */
export function codeRecallRepository(query: string, repoId: string): string | undefined {
  const personalEvent = /\b(visit|visited|trip|travel|appointment|dinner|lunch|machines?|factory|client meeting)\b/i;
  const codeSubject = /\b(repo(?:sitory)?|branch|commit|pull request|code|daemon|deployment|build|test|bug|fix|project|task|ticket)\b/i;
  return needsRecall(query) && personalEvent.test(query) && !codeSubject.test(query) ? undefined : repoId;
}

const navigation = new Set(('remember recall decide decided decision decisions previously previous earlier last time history ' +
  'leave left context resume continue agree agreed unfinished still next already yet status fix fixed resolve resolved ship shipped ' +
  'deploy deployed implement implemented complete completed approve approved merge merged revert reverted cancel cancelled canceled ' +
  'defer deferred now before about happen happened yesterday last night week month year ago many much').split(' '));

export const recallSubjectTerms = (query: string) => recallTerms(query).filter(term => !navigation.has(term));
