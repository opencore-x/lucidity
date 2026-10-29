// Opt-in live-provider evaluation. Sends synthetic fixtures only; no tools or private corpus.
// Build shared/runtime/daemon, then node apps/daemon/scripts/recall-provider-evaluation.mjs OUTPUT.json
import { ClaudeAgentExecutor, CodexExecutor, RECALL_GUIDANCE, withCurrentContext } from '../../../packages/runtime/dist/index.js';
import { evaluationDocuments } from '../dist/recall/evaluation.js';
import { ConversationRecall } from '../dist/recall/conversations.js';
import { RuntimeStore } from '../dist/runtimeStore.js';
import { handoffPrompt } from '../dist/handoff.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const output = process.argv[2];
if (!output) throw Error('Provide a receipt path. This script makes live provider requests.');
const providerOption = process.argv.find(arg => arg.startsWith('--provider='))?.slice('--provider='.length);
if (providerOption && !['claude', 'codex'].includes(providerOption)) throw Error('Provider must be claude or codex.');
const providers = providerOption ? [providerOption] : ['claude', 'codex'];
const cwd = mkdtempSync(join(tmpdir(), 'lucidity-provider-evaluation-'));
const store = new RuntimeStore(join(cwd, 'runtime.sqlite'));
const docs = evaluationDocuments();
const recall = new ConversationRecall(store, { recallDocuments: () => docs, recallScope: () => 'fixture-v1' },
  () => ({ apiUrl: 'https://fixture.invalid', apiKey: 'synthetic' }));
const started = performance.now();
const selected = recall.search({ query: 'architecture storage archive purple semantic', repoId: 'opencore/lucidity', limit: 12 });
const evidence = selected.hits.map(hit => {
  const read = recall.read(hit.id, hit.revision);
  if (read.status !== 'available') throw Error('Unresolvable fixture citation');
  return { id: hit.id, revision: hit.revision, href: `lucidity://recall/source?id=${hit.id}&revision=${hit.revision}`,
    authority: read.document.authority, text: read.document.text };
});
const retrievalMs = performance.now() - started;
const current = { id: 'task-current', href: 'https://fixture.invalid/tasks/531', authority: 'live',
  text: 'Project ID project-a, task #531: completed. Owner: Sam. Next task #532: pending, add conversation search. Milestone: recall.' };
const packet = { evidence: [...evidence, { id: 'old-task', authority: 'original', text: 'Earlier chat: #531 is pending.' }, current],
  coverage: 'Synthetic project-a only. Deleted and access-revoked sources are unavailable. No evidence about a quantum aquarium.' };
const question = 'Where did we leave project-a, why, and what should happen next? Also answer briefly: which storage choice is current; did we approve semantic search; what is the archive grace period; why purple; and what did we decide about the quantum aquarium? Cite supplied links when present. Do not use tools.';
const systemPrompt = RECALL_GUIDANCE + '\nThis is a synthetic acceptance evaluation. Answer only from supplied evidence in at most 300 words.';
const receipt = { corpus: 'synthetic-provider-v1', retrievalMs, evidenceChars: JSON.stringify(packet).length,
  cases: [], checks: 'Manual answer review required: valid citations, no stale claims, explicit vs inferred rationale, missing evidence, source coverage, native session reuse.' };
const events = { claude: [], codex: [] };
const executors = { claude: new ClaudeAgentExecutor({ onSessionEvent: e => events.claude.push(e) }),
  codex: new CodexExecutor({ onSessionEvent: e => events.codex.push(e) }) };
const save = () => writeFileSync(output, JSON.stringify({ ...receipt, sessionEvents: events }, null, 2) + '\n');
async function run(provider, id, prompt, context, resume) {
  const userPrompt = withCurrentContext(prompt, { recall: context ? JSON.stringify(context) : undefined });
  const start = performance.now();
  const result = await executors[provider].run({ cwd, noTools: true, systemPrompt, userPrompt, resume,
    ...(provider === 'claude' ? { model: 'haiku' } : {}), timeoutMs: 120000 });
  receipt.cases.push({ provider, id, inputChars: userPrompt.length, durationMs: performance.now() - start,
    resumed: !!resume, sameSession: resume ? result.sessionId === resume : undefined, ...result });
  save(); console.log(`${provider} ${id}: ${Math.round(performance.now() - start)}ms`);
  return result;
}
try {
  if (process.argv.includes('--rationale-suite')) {
    const fixture = (id, text) => ({ evidence: [{ id, authority: 'original',
      href: `https://fixture.invalid/turn/${id}`, text }], coverage: 'Only this synthetic original user message is available.' });
    const cases = [
      { id: 'natural-architecture-question', question: 'Why did we decide to keep Lucidity’s architecture instead of adopting Pi Durable?', context: packet },
      { id: 'explicit-scheduling-reason', question: 'Why did we choose weekly reports?',
        context: fixture('weekly', 'User: Use weekly reports because the pilot team requested that cadence.') },
      { id: 'choice-without-reason', question: 'Why did we choose blue for the chart?',
        context: fixture('blue', 'User: Use blue for the chart.') },
      { id: 'unapproved-proposal', question: 'Why did we decide to move the CI jobs to a remote service?',
        context: fixture('ci-proposal', 'User: We could move CI jobs to a remote service. Let’s evaluate that before deciding.') },
    ];
    receipt.rationaleFixtures = cases;
    for (const provider of providers) for (const item of cases) await run(provider, item.id, item.question, item.context);
  } else if (process.argv.includes('--rationale-only')) {
    for (const provider of providers) await run(provider, 'explicit-architecture-rationale',
      'Why did we decide to keep Lucidity’s architecture instead of adopting Pi Durable? Distinguish the recorded reason from your interpretation.', packet);
  } else {
    for (const provider of providers) {
      await run(provider, 'no-evidence-baseline', question);
      const first = await run(provider, 'fresh-project-recall', question, packet);
      const updated = { evidence: [{ id: 'latest-storage', href: 'https://fixture.invalid/turn/latest', authority: 'original',
        text: 'Later correction from user: use encrypted local SQLite, not plain SQLite. Task #532 is now completed in the live task record.' }],
        coverage: 'Earlier purple source deleted; its reason was never recorded. Other-project membership was revoked: no evidence can be read there.' };
      await run(provider, 'resumed-correction-and-unavailability', 'What is the current storage decision and #532 status? Why purple? What do we know about the revoked other project?', updated, first.sessionId);
    }
    if (!providerOption) {
      const prior = receipt.cases.find(c => c.provider === 'claude' && c.id === 'fresh-project-recall');
      await run('codex', 'provider-switch-from-claude', handoffPrompt(question,
        { from: 'claude', transcript: `User: ${question}\nClaude: ${prior.text}` }, { coding: false }), packet);
    }
  }
} finally {
  await Promise.all(Object.values(executors).map(e => e.dispose())); save();
  store.close(); rmSync(cwd, { recursive: true, force: true });
}
