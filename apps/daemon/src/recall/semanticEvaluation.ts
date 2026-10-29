import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluationCases, evaluationDocuments } from './evaluation.js';
import { ConversationRecall } from './conversations.js';
import { RuntimeStore } from '../runtimeStore.js';

/** Actual on-device candidate, deliberately outside the production retrieval path. */
const documents = evaluationDocuments();
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const strings = [...documents.map(d => d.text), ...evaluationCases.map(c => c.query)];
const start = performance.now();
const processResult = spawnSync(process.argv[2]!, [], { input: JSON.stringify(strings), encoding: 'utf8', maxBuffer: 8_000_000 });
if (processResult.status !== 0) throw new Error(processResult.stderr || 'Local embedding candidate unavailable.');
const embedding = JSON.parse(processResult.stdout) as { engine: string; revision: number; dimension: number; loadMs: number; inferenceMs: number[]; vectors: number[][]; os: string };
const wallMs = performance.now() - start;
const root = mkdtempSync(join(tmpdir(), 'recall-semantic-eval-'));
const runtime = new RuntimeStore(join(root, 'runtime.sqlite'));
const vectorPath = join(root, 'vectors.sqlite'), db = new DatabaseSync(vectorPath);
try {
  let eligible = documents;
  let account = 'synthetic-owner';
  const recall = new ConversationRecall(runtime, { recallDocuments: () => eligible, recallScope: () => JSON.stringify(eligible.map(d => [d.id, d.revision])) },
    () => ({ apiUrl: 'https://fixture.invalid', apiKey: account }));
  const model = `${embedding.engine}:${embedding.revision}:${embedding.dimension}:synthetic-v1`;
  db.exec('CREATE TABLE vectors(id TEXT PRIMARY KEY, revision TEXT, model TEXT, vector BLOB)');
  for (const [i, doc] of documents.entries()) db.prepare('INSERT INTO vectors VALUES (?,?,?,?)').run(doc.id, doc.revision, model, Buffer.from(new Float32Array(embedding.vectors[i]!).buffer));
  const cosine = (a: number[], b: Float32Array) => {
    let dot = 0, aa = 0, bb = 0;
    for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; aa += a[i]! ** 2; bb += b[i]! ** 2; }
    return dot / Math.sqrt(aa * bb);
  };
  function retrieve(index: number, expectedModel = model, threshold = 0.5) {
    const c = evaluationCases[index]!, repoId = 'repoId' in c ? c.repoId : 'opencore/lucidity';
    // This call rechecks account and current scope before either retrieval path can run.
    const lexical = recall.search({ query: c.query, repoId, limit: 5 }).hits;
    const query = embedding.vectors[documents.length + index]!;
    const semantic = (db.prepare('SELECT * FROM vectors WHERE model=?').all(expectedModel) as { id: string; revision: string; vector: Uint8Array }[])
      .flatMap(row => {
        const current = recall.read(row.id, row.revision);
        if (current.status !== 'available' || current.document.repoId !== repoId) return [];
        const bytes = Uint8Array.from(row.vector);
        const similarity = cosine(query, new Float32Array(bytes.buffer));
        return similarity >= threshold ? [{ id: row.id, similarity }] : [];
      }).sort((a, b) => b.similarity - a.similarity).slice(0, 5);
    // Fixed before seeing candidate results: cosine >= .5, top 5 per leg, reciprocal rank fusion k=60.
    const scores = new Map<string, number>();
    for (const ranking of [lexical, semantic]) ranking.forEach((item, i) => scores.set(item.id, (scores.get(item.id) ?? 0) + 1 / (60 + i + 1)));
    return { ids: [...scores].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([id]) => id), semantic };
  }
  const cases = evaluationCases.map((c, index) => {
    const times: number[] = [];
    let result = retrieve(index);
    for (let n = 0; n < 20; n++) { const before = performance.now(); result = retrieve(index); times.push(performance.now() - before); }
    const relevant: readonly string[] = c.relevant, correct = result.ids.filter(id => relevant.includes(id)).length;
    return { id: c.id, returned: result.ids, semantic: result.semantic, relevant,
      recallAt5: relevant.length ? correct / relevant.length : Number(result.ids.length === 0),
      precisionAt5: result.ids.length ? correct / result.ids.length : Number(relevant.length === 0),
      queryEmbeddingMs: embedding.inferenceMs[documents.length + index], warmRetrievalP50Ms: times.sort((a, b) => a - b)[10],
      contextChars: JSON.stringify(result.ids.map(id => documents.find(d => d.id === id))).length };
  });
  const guards: Record<string, boolean> = {};
  const thresholdSweep = [0.1, 0.2, 0.3, 0.4].map(threshold => {
    const rows = evaluationCases.map((c, i) => {
      const result = retrieve(i, model, threshold), relevant: readonly string[] = c.relevant;
      const correct = result.ids.filter(id => relevant.includes(id)).length;
      return { id: c.id, returned: result.ids, recallAt5: relevant.length ? correct / relevant.length : Number(result.ids.length === 0),
        precisionAt5: result.ids.length ? correct / result.ids.length : Number(relevant.length === 0) };
    });
    return { threshold, recallAt5: rows.reduce((n, r) => n + r.recallAt5, 0) / rows.length,
      precisionAt5: rows.reduce((n, r) => n + r.precisionAt5, 0) / rows.length, cases: rows };
  });
  guards.semanticCandidateExists = retrieve(0, model, -1).semantic.some(d => d.id === 'keep');
  guards.scope = retrieve(evaluationCases.length - 1, model, -1).semantic.every(d => d.id === 'other-project');
  for (const reason of ['deleted', 'forgotten', 'access-revoked']) {
    eligible = documents.filter(d => d.id !== 'keep');
    guards[reason] = !retrieve(0, model, -1).ids.includes('keep');
    eligible = documents;
  }
  eligible = documents.map(d => d.id === 'keep' ? { ...d, revision: 'edited', text: 'New unrelated words.' } : d);
  guards.edited = !retrieve(0, model, -1).semantic.some(d => d.id === 'keep');
  eligible = documents;
  guards.modelVersion = retrieve(0, 'obsolete-version', -1).semantic.length === 0;
  account = 'other-owner';
  try { retrieve(0); guards.account = false; } catch { guards.account = true; }
  if (Object.values(guards).some(v => !v)) throw new Error('Candidate source guard failed.');
  const result = { corpus: 'synthetic-v1', candidate: embedding.engine, modelRevision: embedding.revision, dimensions: embedding.dimension, os: embedding.os,
    decision: 'Evaluate the reported quality before enabling; this script does not change production retrieval.',
    threshold: 0.5, fusion: 'Reciprocal rank fusion k=60; top 5 lexical and semantic; top 5 output',
    sources: documents.length, processWallMs: wallMs, modelLoadMs: embedding.loadMs,
    documentEmbeddingMs: embedding.inferenceMs.slice(0, documents.length), vectorsDatabaseBytes: statSync(vectorPath).size,
    inferenceCostUsd: 0, externalProcessing: false, guards,
    thresholdSweep: { note: 'Diagnostic sweep added after the fixed .5 candidate failed both paraphrases. These are tuning observations on the same 12 cases, not held-out validation.', results: thresholdSweep },
    recallAt5: cases.reduce((n, c) => n + c.recallAt5, 0) / cases.length,
    precisionAt5: cases.reduce((n, c) => n + c.precisionAt5, 0) / cases.length,
    limitations: '12 synthetic sources/questions; no answer-quality measurement; no production-scale or multilingual claim. macOS model availability is required. Cached vectors are accepted only against current canonical source revisions and scope.', cases };
  writeFileSync(process.argv[3]!, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ recallAt5: result.recallAt5, precisionAt5: result.precisionAt5, guards, vectorsDatabaseBytes: result.vectorsDatabaseBytes }));
} finally { db.close(); runtime.close(); rmSync(root, { recursive: true, force: true }); }
