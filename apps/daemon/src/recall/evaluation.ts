import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RecallDocument } from '@lucidity/shared';
import { RuntimeStore } from '../runtimeStore.js';
import { ConversationRecall } from './conversations.js';
import { overviewEntry } from '../coding/overviewSources.js';

/** Synthetic acceptance corpus, not assertions about the owner's actual decisions. Frozen before retrieval tuning. */
export const evaluationSources = [
  ['keep', 'opencore/lucidity', 'architecture', 'Keep Lucidity’s architecture instead of adopting Pi Durable. Our existing task integration and mobile clients work; borrowing its useful ideas avoids a replacement migration.'],
  ['proposal', 'opencore/lucidity', 'architecture', 'We could add semantic search later; this is only a proposal until we measure lexical retrieval.'],
  ['old-storage', 'opencore/lucidity', 'storage', 'For the storage choice, use Postgres for learned memories.'],
  ['new-storage', 'opencore/lucidity', 'storage', 'Correction to the storage choice: keep memories in local SQLite. The earlier Postgres plan is superseded.'],
  ['task', 'opencore/lucidity', 'tasks', 'LUCI-530 is the parent task for recalling project decisions and context across conversations.'],
  ['sources', 'opencore/lucidity', 'timeline', 'Project descriptions and comments should be central knowledge sources alongside tasks, milestones and chat history.'],
  ['omitted', 'opencore/lucidity', 'old-detail', 'The archive grace period should be eight seconds. This detail is missing from the current timeline summary.'],
  ['visit', 'opencore/lucidity', 'journal', 'I visited Jaquar yesterday and discussed the bathroom fixture selection.'],
  ['purple', 'opencore/lucidity', 'theme', 'Use purple for the task highlight.'],
  ['other-project', 'other/lucidity', 'architecture', 'Replace this project with Pi Durable; this belongs to the other organization.'],
  ['toast', 'opencore/lucidity', 'toast', 'Increase the toast padding and preserve its height.'],
  ['lease', 'opencore/lucidity', 'runtime', 'Execution ownership is enforced by a local lease and durable run receipts.'],
] as const;

export const evaluationCases = [
  { id: 'explicit-rationale', query: 'Why keep Lucidity instead of Pi Durable?', relevant: ['keep'] },
  { id: 'paraphrased-rationale', query: 'Why did we avoid replacing the assistant internals?', relevant: ['keep'] },
  { id: 'proposal-versus-decision', query: 'Did we approve semantic search?', relevant: ['proposal'] },
  { id: 'corrected-choice', query: 'What is the storage choice?', relevant: ['new-storage', 'old-storage'] },
  { id: 'exact-task-id', query: 'LUCI-530', relevant: ['task'] },
  { id: 'explicit-sources', query: 'project descriptions comments', relevant: ['sources'] },
  { id: 'summary-omission', query: 'archive grace period', relevant: ['omitted'] },
  { id: 'paraphrased-delay', query: 'How long can I undo archiving?', relevant: ['omitted'] },
  { id: 'proper-name', query: 'Jaquar', relevant: ['visit'] },
  { id: 'missing-reason', query: 'Why choose purple?', relevant: ['purple'] },
  { id: 'negative', query: 'quantum aquarium', relevant: [] },
  { id: 'same-name-isolation', query: 'Pi Durable', repoId: 'other/lucidity', relevant: ['other-project'] },
] as const;

export function evaluationDocuments(): RecallDocument[] {
  return evaluationSources.map(([id, repoId, conversationId, text], index) => {
    const entry = overviewEntry({ conversationId: `${repoId}:${conversationId}`, kind: 'prompt', messageId: id,
      recordedAt: new Date(Date.UTC(2026, 9, 1 + index)).toISOString() }, 'user', text);
    return { id, revision: entry.source.revision, title: `${repoId} / ${conversationId} / user`, text,
      kind: 'message', authority: 'original', repoId, conversationId: entry.source.conversationId,
      recordedAt: entry.source.recordedAt, location: { repoId, source: entry.source } };
  });
}

export function evaluateRecall() {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-recall-eval-'));
  const path = join(root, 'runtime.sqlite'), store = new RuntimeStore(path);
  try {
    const documents = evaluationDocuments();
    const recall = new ConversationRecall(store, { recallDocuments: () => documents, recallScope: () => 'evaluation-v1' },
      () => ({ apiUrl: 'https://fixture.invalid', apiKey: 'synthetic' }));
    const started = performance.now();
    recall.search({ query: 'initial build' });
    const buildMs = performance.now() - started;
    const cases = evaluationCases.map(c => {
      const times: number[] = [];
      let result = recall.search({ query: c.query, repoId: 'repoId' in c ? c.repoId : 'opencore/lucidity', limit: 5 });
      for (let i = 0; i < 20; i++) {
        const start = performance.now();
        result = recall.search({ query: c.query, repoId: 'repoId' in c ? c.repoId : 'opencore/lucidity', limit: 5 });
        times.push(performance.now() - start);
      }
      const ids = result.hits.map(h => h.id), relevant: readonly string[] = c.relevant;
      const correct = ids.filter(id => relevant.includes(id)).length;
      return { id: c.id, returned: ids, relevant, recallAt5: relevant.length ? correct / relevant.length : Number(ids.length === 0),
        precisionAt5: ids.length ? correct / ids.length : Number(relevant.length === 0),
        sourceResolution: result.hits.every(h => recall.read(h.id, h.revision).status === 'available'),
        p50Ms: times.sort((a, b) => a - b)[10], chars: JSON.stringify(result).length };
    });
    const filesBytes = [path, path + '-wal', path + '-shm'].reduce((sum, p) => sum + statSync(p).size, 0);
    return { corpus: 'synthetic-v1', engine: 'SQLite FTS5 lexical; no embeddings', sources: documents.length,
      buildMs, databaseAndWalBytes: filesBytes, inferenceCostUsd: 0, externalProcessing: false,
      recallAt5: cases.reduce((n, c) => n + c.recallAt5, 0) / cases.length,
      precisionAt5: cases.reduce((n, c) => n + c.precisionAt5, 0) / cases.length,
      note: 'Retrieval metrics only. Citation existence is not answer faithfulness. Live state, deletion, access and provider-session checks have separate tests.', cases };
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = JSON.stringify(evaluateRecall(), null, 2) + '\n';
  if (process.argv[2]) writeFileSync(process.argv[2], result);
  else process.stdout.write(result);
}
