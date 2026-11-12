import { recallTerms } from '@lucidity/shared';

const historical = /\b(remember|recall|decid\w*|previous\w*|earlier|last time|leave|left|context|history|why|resume|continue|agreed?|unfinished|still|next|already|yet|status|fixed|resolved|shipped|deployed|implemented|completed|approved|merged|reverted|cancelled|canceled|deferred)\b/i;
const statusQuestion = /\b(did|have|has|had|was|were)\b.{0,120}\b(fix|ship|deploy|implement|complete|approve|merge|revert|cancel|defer)\b/i;
export const needsRecall = (query: string) => historical.test(query) || statusQuestion.test(query);

const navigation = new Set(('remember recall decide decided decision decisions previously previous earlier last time history ' +
  'leave left context resume continue agree agreed unfinished still next already yet status fix fixed resolve resolved ship shipped ' +
  'deploy deployed implement implemented complete completed approve approved merge merged revert reverted cancel cancelled canceled ' +
  'defer deferred now before about happen happened').split(' '));

export const recallSubjectTerms = (query: string) => recallTerms(query).filter(term => !navigation.has(term));
